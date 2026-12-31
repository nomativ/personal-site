// The browser side of the live agent: holds the conversation, runs the tools
// against the sim, and calls /api/agent one step at a time.
import type Anthropic from '@anthropic-ai/sdk'
import { AREAS, City, Plan, PlanStep, Zone, describe, idx, neighbors, tick } from './sim'

export type AgentEvent =
  | { type: 'text'; text: string }
  | { type: 'status'; text: string }
  | { type: 'plan'; plan: Plan; answer: (a: PlanAnswer) => void }
  | { type: 'error'; text: string }

export type PlanAnswer = { accepted: true; leftOut: number[]; result: string } | { accepted: false; problem?: string }

export interface LiveDeps {
  getCity: () => City
  setCity: (c: City) => void
  emit: (e: AgentEvent) => void
  signal: AbortSignal
}

const MAX_STEPS = 8
const WEEK_SHOWN_MS = 700 // so the visitor sees each skipped week happen

function cityText(c: City): string {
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
  const { name, about, zones } = AREAS[c.area]
  const legend = `# road, . green space, h (resLow) ${zones.resLow.name}, a (resHigh) ${zones.resHigh.name}, s (com) ${zones.com.name}, i (ind) ${zones.ind.name}; capitals are zoned lots still waiting to grow`
  return [
    `This is ${name}: ${about}.`,
    describe(c),
    `Map, ${c.w} columns (x 0-${c.w - 1}) by ${c.h} rows (y 0-${c.h - 1}). ${legend}.`,
    `Neighborhoods: ${c.hoods.join(', ')} (by quarter of the map).`,
    rows.join('\n'),
  ].join('\n')
}

interface RawStep { label: string; kind: 'road' | 'zone' | 'bulldoze'; zone: Zone | 'none'; optional: boolean; cells: { x: number; y: number }[] }

function toPlan(c: City, input: { title: string; steps: RawStep[] }, id: string): Plan | string {
  if (!input?.steps?.length) return 'A plan needs at least one step.'
  if (input.steps.length > 8) return 'At most 8 steps.'
  const steps: PlanStep[] = []
  const roads = new Set<number>()
  c.cells.forEach((cell, i) => cell.road && roads.add(i))
  for (const [n, s] of input.steps.entries()) {
    if (s.cells.length > 40) return `Step ${n + 1} has more than 40 cells.`
    const bad = s.cells.find((p) => p.x < 0 || p.y < 0 || p.x >= c.w || p.y >= c.h)
    if (bad) return `Step ${n + 1} has a cell off the map: ${bad.x},${bad.y}.`
    if (s.kind === 'zone' && s.zone === 'none') return `Step ${n + 1} zones but names no zone.`
    const cells = s.cells.map((p) => idx(c, p.x, p.y))
    if (s.kind === 'road') cells.forEach((i) => roads.add(i))
    if (s.kind === 'bulldoze') cells.forEach((i) => roads.delete(i))
    if (s.kind === 'zone') {
      const at = (i: number) => `${i % c.w},${Math.floor(i / c.w)}`
      const onRoad = cells.filter((i) => roads.has(i))
      if (onRoad.length) return `Step ${n + 1} zones road cells: ${onRoad.map(at).join(' ')}.`
      const cutOff = cells.filter((i) => !neighbors(c, i).some((k) => roads.has(k)))
      if (cutOff.length) return `Step ${n + 1} zones cells that touch no road, so nothing would grow: ${cutOff.map(at).join(' ')}.`
    }
    steps.push({
      item: n + 1,
      label: s.label,
      kind: s.kind,
      zone: s.zone === 'none' ? undefined : s.zone,
      optional: s.optional,
      cells,
    })
  }
  // A road that later lots depend on can't be left out on its own, or they would never grow.
  const sure = new Set<number>()
  c.cells.forEach((cell, i) => cell.road && sure.add(i))
  for (const s of steps) {
    if (s.kind === 'road' && !s.optional) s.cells.forEach((i) => sure.add(i))
    if (s.kind === 'bulldoze') s.cells.forEach((i) => sure.delete(i))
  }
  const needy = steps.filter((s) => s.kind === 'zone').flatMap((s) => s.cells)
    .filter((i) => !neighbors(c, i).some((k) => sure.has(k)))
  for (const s of steps)
    if (s.kind === 'road' && s.optional && needy.some((i) => neighbors(c, i).some((k) => s.cells.includes(k)))) s.optional = false
  // Nor can clearing a road be left out when a later step zones that same spot.
  steps.forEach((s, n) => {
    if (s.kind === 'bulldoze' && s.cells.some((i) => c.cells[i].road && steps.slice(n + 1).some((z) => z.kind === 'zone' && z.cells.includes(i)))) s.optional = false
  })
  return { id, title: input.title, steps }
}

/** Runs one visitor turn: calls the agent until it stops, running tools in between. */
export async function runTurn(history: Anthropic.MessageParam[], text: string, deps: LiveDeps) {
  history.push({ role: 'user', content: text })
  for (let step = 0; step < MAX_STEPS; step++) {
    if (deps.signal.aborted) return
    deps.emit({ type: 'status', text: step === 0 ? 'Thinking' : 'Working' })
    // An unanswered message is taken back. Tool results stay: they pair with the calls
    // before them, and what they report has already happened in the city.
    const takeBack = () => {
      if (step === 0) history.pop()
    }
    let res: Response
    let data
    try {
      res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: history }),
        signal: deps.signal,
      })
      data = await res.json()
    } catch (err) {
      takeBack()
      throw err
    }
    if (!res.ok) {
      takeBack()
      deps.emit({ type: 'error', text: errorText(data.error) })
      return
    }
    const content = data.content as Anthropic.ContentBlock[]
    // Cut off, declined or malformed: nothing in it may run or stay in the history.
    if (!['tool_use', 'end_turn', 'stop_sequence'].includes(data.stop_reason) || !content.length) {
      takeBack()
      deps.emit({ type: 'error', text: data.stop_reason === 'refusal' ? "The agent won't help with that one." : errorText('failed') })
      return
    }
    history.push({ role: 'assistant', content })
    for (const b of content) if (b.type === 'text' && b.text.trim()) deps.emit({ type: 'text', text: b.text })
    if (data.stop_reason !== 'tool_use') return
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
    let ran = 0
    while (ran < weeks && !deps.signal.aborted) {
      deps.setCity(tick(deps.getCity()))
      ran++
      await pause(WEEK_SHOWN_MS, deps.signal)
    }
    const early = ran < weeks ? ' The player pressed Stop before the rest.' : ''
    return { content: `Ran ${ran} weeks.${early}\n${describe(deps.getCity())}` }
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
    if (!answer.accepted && answer.problem) return { content: `The player accepted, but nothing was built: ${answer.problem}`, is_error: true }
    if (!answer.accepted) return { content: 'The player rejected the card. Nothing changed. Ask what should be different.' }
    const left = answer.leftOut.length ? ` Left out steps: ${answer.leftOut.join(', ')}.` : ''
    return { content: `The player accepted the card.${left} ${answer.result}` }
  }
  return { content: `Unknown tool ${b.name}.`, is_error: true }
}

/** Waits, or returns at once when the visitor presses Stop. */
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve()
    const done = () => {
      clearTimeout(t)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const t = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}

function errorText(code: string): string {
  switch (code) {
    case 'daily_cap':
      return "The agent has used today's budget. Come back tomorrow."
    case 'visitor_cap':
      return "You've used today's turns with the agent. Come back tomorrow."
    case 'too_long':
      return 'This conversation is too long. Start over to keep going.'
    case 'not_configured':
      return "The live agent isn't set up here yet."
    case 'busy':
      return 'The agent is busy right now. Try again in a minute.'
    default:
      return "The agent couldn't answer just now. Try again."
  }
}
