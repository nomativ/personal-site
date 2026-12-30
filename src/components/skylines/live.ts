// The browser side of the live agent: holds the conversation, runs the tools
// against the sim, and calls /api/agent one step at a time.
import type Anthropic from '@anthropic-ai/sdk'
import { City, Plan, PlanStep, Zone, describe, idx, tick } from './sim'

export type AgentEvent =
  | { type: 'text'; text: string }
  | { type: 'status'; text: string }
  | { type: 'plan'; plan: Plan; answer: (a: PlanAnswer) => void }
  | { type: 'error'; text: string }

export type PlanAnswer = { accepted: true; leftOut: number[]; result: string } | { accepted: false }

export interface LiveDeps {
  getCity: () => City
  setCity: (c: City) => void
  emit: (e: AgentEvent) => void
  signal: AbortSignal
}

const MAX_STEPS = 8
const LEGEND = "# road, . empty, h small houses, a apartments, s shops, i industry; capitals are zoned lots still waiting to grow"

export function cityText(c: City): string {
  const rows: string[] = []
  for (let y = 0; y < c.h; y++) {
    let row = ''
    for (let x = 0; x < c.w; x++) {
      const cell = c.cells[idx(c, x, y)]
      if (cell.road) row += '#'
      else if (!cell.zone) row += '.'
      else {
        const ch = { resLow: 'h', resHigh: 'a', com: 's', ind: 'i' }[cell.zone]
        row += cell.built ? ch : ch.toUpperCase()
      }
    }
    rows.push(`${String(y).padStart(2)} ${row}`)
  }
  return [
    describe(c),
    `Map, ${c.w} columns (x 0-${c.w - 1}) by ${c.h} rows (y 0-${c.h - 1}). ${LEGEND}.`,
    `Neighborhoods: ${c.hoods.join(', ')} (by quarter of the map).`,
    rows.join('\n'),
  ].join('\n')
}

interface RawStep { label: string; kind: 'road' | 'zone' | 'bulldoze'; zone: Zone | 'none'; optional: boolean; cells: { x: number; y: number }[] }

function toPlan(c: City, input: { title: string; steps: RawStep[] }, id: string): Plan | string {
  if (!input?.steps?.length) return 'A plan needs at least one step.'
  if (input.steps.length > 8) return 'At most 8 steps.'
  const steps: PlanStep[] = []
  for (const [n, s] of input.steps.entries()) {
    if (s.cells.length > 40) return `Step ${n + 1} has more than 40 cells.`
    const bad = s.cells.find((p) => p.x < 0 || p.y < 0 || p.x >= c.w || p.y >= c.h)
    if (bad) return `Step ${n + 1} has a cell off the map: ${bad.x},${bad.y}.`
    if (s.kind === 'zone' && s.zone === 'none') return `Step ${n + 1} zones but names no zone.`
    steps.push({
      item: n + 1,
      label: s.label,
      kind: s.kind,
      zone: s.zone === 'none' ? undefined : s.zone,
      optional: s.optional,
      cells: s.cells.map((p) => idx(c, p.x, p.y)),
    })
  }
  return { id, title: input.title, steps }
}

/** Runs one visitor turn: calls the agent until it stops, running tools in between. */
export async function runTurn(history: Anthropic.MessageParam[], text: string, deps: LiveDeps) {
  history.push({ role: 'user', content: text })
  for (let step = 0; step < MAX_STEPS; step++) {
    if (deps.signal.aborted) return
    deps.emit({ type: 'status', text: step === 0 ? 'Thinking' : 'Working' })
    const res = await fetch('/api/agent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: history }),
      signal: deps.signal,
    })
    const data = await res.json().catch(() => ({ error: 'failed' }))
    if (!res.ok) {
      history.pop() // the turn never reached the model; keep the history valid
      deps.emit({ type: 'error', text: errorText(data.error) })
      return
    }
    const content = data.content as Anthropic.ContentBlock[]
    history.push({ role: 'assistant', content })
    for (const b of content) if (b.type === 'text' && b.text.trim()) deps.emit({ type: 'text', text: b.text })
    if (data.stop_reason !== 'tool_use') {
      if (data.stop_reason === 'refusal') deps.emit({ type: 'error', text: "The agent won't help with that one." })
      return
    }
    const results: Anthropic.ToolResultBlockParam[] = []
    for (const b of content) {
      if (b.type !== 'tool_use') continue
      if (deps.signal.aborted) {
        results.push({ type: 'tool_result', tool_use_id: b.id, content: 'The player pressed Stop. Nothing was done.', is_error: true })
        continue
      }
      results.push({ type: 'tool_result', tool_use_id: b.id, ...(await runTool(b, deps)) })
    }
    history.push({ role: 'user', content: results })
    if (deps.signal.aborted) return
  }
  deps.emit({ type: 'error', text: 'The agent took too many steps, so I stopped it.' })
}

async function runTool(b: Anthropic.ToolUseBlock, deps: LiveDeps): Promise<{ content: string; is_error?: boolean }> {
  const city = deps.getCity()
  if (b.name === 'get_city') {
    deps.emit({ type: 'status', text: 'Reading the city' })
    return { content: cityText(city) }
  }
  if (b.name === 'run_weeks') {
    const weeks = Math.max(1, Math.min(8, Number((b.input as { weeks: number }).weeks) || 1))
    deps.emit({ type: 'status', text: `Running ${weeks} ${weeks === 1 ? 'week' : 'weeks'}` })
    let c = city
    for (let i = 0; i < weeks; i++) c = tick(c)
    deps.setCity(c)
    return { content: `Ran ${weeks} weeks, then paused.\n${describe(c)}` }
  }
  if (b.name === 'offer_plan') {
    const plan = toPlan(city, b.input as { title: string; steps: RawStep[] }, b.id)
    if (typeof plan === 'string') return { content: plan, is_error: true }
    deps.emit({ type: 'status', text: 'Waiting for your answer' })
    const answer = await new Promise<PlanAnswer>((resolve) => {
      deps.signal.addEventListener('abort', () => resolve({ accepted: false }), { once: true })
      deps.emit({ type: 'plan', plan, answer: resolve })
    })
    if (deps.signal.aborted) return { content: 'The player pressed Stop. Nothing was done.', is_error: true }
    if (!answer.accepted) return { content: 'The player rejected the card. Nothing changed. Ask what should be different.' }
    const left = answer.leftOut.length ? ` Left out steps: ${answer.leftOut.join(', ')}.` : ''
    return { content: `The player accepted the card.${left} ${answer.result}` }
  }
  return { content: `Unknown tool ${b.name}.`, is_error: true }
}

function errorText(code: string): string {
  switch (code) {
    case 'daily_cap':
      return "The agent has used today's budget. Come back tomorrow, or keep building by hand."
    case 'visitor_cap':
      return "You've used today's turns with the agent. Come back tomorrow."
    case 'too_long':
      return 'This conversation is too long. Start over to keep going.'
    case 'busy':
      return 'The agent is busy right now. Try again in a minute.'
    default:
      return "The agent couldn't answer just now. Try again."
  }
}
