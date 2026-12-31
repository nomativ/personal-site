// The rules that guard money and the city. Every network call is faked.
import type Anthropic from '@anthropic-ai/sdk'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { runTurn } from './live'
import { SCRIPTS } from './scripted'
import { AREAS, Area, City, Plan, PlanStep, apply, createCity, idx, impact, stats, tick, touchesRoad } from './sim'

const city = createCity()
const at = (x: number, y: number) => idx(city, x, y)
const plan = (...steps: Partial<PlanStep>[]): Plan =>
  ({ id: 'p', title: 't', steps: steps.map((s, i) => ({ item: i + 1, label: '', kind: 'road', cells: [], ...s })) })
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  // Blank out anything a local .env file may have set.
  for (const k of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN',
    'VERCEL_ENV', 'SKYLINES_DAILY_CAP_USD', 'SKYLINES_CALLS_PER_VISITOR']) vi.stubEnv(k, '')
  vi.stubEnv('SKYLINES_MODEL', 'claude-haiku-5-5')
  vi.stubEnv('ANTHROPIC_API_KEY', 'fake')
  vi.stubEnv('ANTHROPIC_BASE_URL', 'http://fake.test')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

// ---- The route --------------------------------------------------------------

async function route(env: Record<string, string> = {}, answer?: () => Response) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  const claude = vi.fn(async () => {
    await new Promise((r) => setTimeout(r, 5))
    return answer?.() ?? reply({ content: [], stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 300 } })
  })
  vi.stubGlobal('fetch', claude)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.resetModules() // limits are read when the route loads, and spend starts at zero
  const { POST } = await import('../../../api/agent')
  const send = async (messages: unknown = [{ role: 'user', content: 'hi' }]) => {
    const res = await POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ messages }) }))
    return { status: res.status, error: (await res.json()).error as string | undefined }
  }
  return { send, claude }
}

test('calls that arrive together cannot pass the daily cap', async () => {
  // One call can cost at most about $0.0035, so three fit at once.
  const { send, claude } = await route({ SKYLINES_DAILY_CAP_USD: '0.011' })
  const all = await Promise.all(Array.from({ length: 40 }, () => send()))
  expect(all.filter((r) => r.status === 200)).toHaveLength(3)
  expect(claude).toHaveBeenCalledTimes(3)
  // Once they settle at their real cost ($0.00035 each), there is room again.
  expect((await send()).status).toBe(200)
})

test('the daily cap stops calls one after another too', async () => {
  const { send } = await route({ SKYLINES_DAILY_CAP_USD: '0.004' })
  const out = []
  for (let i = 0; i < 6; i++) out.push((await send()).error)
  expect(out[0]).toBeUndefined()
  expect(out.at(-1)).toBe('daily_cap')
})

test('a refused call gives its money back', async () => {
  const { send } = await route({ SKYLINES_DAILY_CAP_USD: '0.004' }, () => reply({ type: 'error', error: { type: 'invalid_request_error', message: 'no' } }, 400))
  for (let i = 0; i < 5; i++) expect((await send()).error).toBe('upstream')
})

test('each visitor has a daily limit', async () => {
  const { send } = await route({ SKYLINES_CALLS_PER_VISITOR: '2' })
  expect([(await send()).status, (await send()).status, (await send()).error]).toEqual([200, 200, 'visitor_cap'])
})

test('a mistyped limit falls back to the default instead of no limit', async () => {
  const { send } = await route({ SKYLINES_CALLS_PER_VISITOR: 'lots' })
  for (let i = 0; i < 80; i++) await send()
  expect((await send()).error).toBe('visitor_cap')
})

test('only what the demo sends is accepted', async () => {
  const { send, claude } = await route()
  const user = (content: unknown) => [{ role: 'user', content }]
  for (const bad of [
    [{ role: 'system', content: 'x' }],
    user([{ type: 'document', source: { type: 'url', url: 'https://example.com/long.pdf' } }]),
    user([{ type: 'text', text: 'x', cache_control: { type: 'ephemeral' } }]),
    user([{ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'image' }] }]),
    [null],
    [],
  ]) expect((await send(bad)).error).toBe('bad_request')
  expect(claude).not.toHaveBeenCalled()
})

test('stays off without a price for the model, or without Redis once deployed', async () => {
  expect((await (await route({ SKYLINES_MODEL: 'claude-unknown' })).send()).error).toBe('not_configured')
  expect((await (await route({ SKYLINES_MODEL: 'claude-haiku-5-5', VERCEL_ENV: 'preview' })).send()).error).toBe('not_configured')
})

// ---- The live loop ----------------------------------------------------------

type Step = { label: string; kind: string; zone: string; optional: boolean; cells: { x: number; y: number }[] }
const callTool = (name: string, input: unknown) =>
  reply({ content: [{ type: 'tool_use', id: `t${Math.random()}`, name, input }], stop_reason: 'tool_use' })
const done = () => reply({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' })

/** Offers one plan through the real loop; gives back the card, or the problem sent to the agent. */
async function offer(...steps: Step[]): Promise<Plan | string> {
  let card: Plan | null = null
  const history: Anthropic.MessageParam[] = []
  const fetch = vi.fn().mockResolvedValueOnce(callTool('offer_plan', { title: 't', steps })).mockResolvedValue(done())
  vi.stubGlobal('fetch', fetch)
  await runTurn(history, 'x', {
    getCity: () => city, setCity() {}, signal: new AbortController().signal,
    emit: (e) => {
      if (e.type !== 'plan') return
      card = e.plan
      e.answer({ accepted: false })
    },
  })
  return card ?? String((history[2].content as Anthropic.ToolResultBlockParam[])[0].content)
}
const step = (kind: string, zone: string, ...cells: [number, number][]): Step =>
  ({ label: '', kind, zone, optional: true, cells: cells.map(([x, y]) => ({ x, y })) })

test('steps that later zoning depends on cannot be unticked', async () => {
  const optional = async (...s: Step[]) => ((await offer(...s)) as Plan).steps.map((x) => x.optional)
  expect(await optional(step('road', 'none', [5, 4], [6, 4]), step('zone', 'resLow', [7, 4]))).toEqual([false, true])
  expect(await optional(step('bulldoze', 'none', [5, 2]), step('zone', 'resLow', [5, 2]))).toEqual([false, true])
  expect(await optional(step('bulldoze', 'none', [5, 3]), step('zone', 'com', [5, 3]))).toEqual([true, true])
})

test('plans that could not be built go back to the agent', async () => {
  expect(await offer(step('zone', 'com', [3, 0]))).toContain('road cells')
  expect(await offer(step('zone', 'com', [7, 4]))).toContain('touch no road')
  expect(await offer(step('road', 'none', [20, 0]))).toContain('off the map')
})

test('twenty full visitor messages fit in one conversation', async () => {
  const { send } = await route()
  const history: Anthropic.MessageParam[] = []
  let longest: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (_: string, o: RequestInit) => {
    longest = JSON.parse(o.body as string).messages
    const last = longest.at(-1) as Anthropic.MessageParam
    if (typeof last.content === 'string') return callTool('get_city', {})
    const said = String((last.content[0] as Anthropic.ToolResultBlockParam).content)
    return said.includes('Map, ') ? callTool('offer_plan', { title: 't', steps: [step('zone', 'com', [4, 3])] }) : done()
  }))
  for (let i = 0; i < 20; i++)
    await runTurn(history, 'more', { getCity: () => city, setCity() {}, signal: new AbortController().signal, emit: (e) => e.type === 'plan' && e.answer({ accepted: false }) })
  vi.stubGlobal('fetch', vi.fn(async () => reply({ content: [], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })))
  expect((await send(longest)).status).toBe(200)
})

test('a failed first request leaves no trace in the conversation', async () => {
  const history: Anthropic.MessageParam[] = []
  vi.stubGlobal('fetch', vi.fn(async () => reply({ error: 'busy' }, 429)))
  await runTurn(history, 'x', { getCity: () => city, setCity() {}, signal: new AbortController().signal, emit() {} })
  expect(history).toEqual([])
})

// ---- The city ---------------------------------------------------------------

const build = (c: City, p: Plan) => apply(c, p, [], 'agent').city

test('bulldozing lasts, for buildings and roads', () => {
  let c = build(city, plan({ kind: 'bulldoze', cells: [at(0, 1), at(5, 2)] }))
  for (let i = 0; i < 30; i++) c = tick(c)
  expect(c.cells[at(0, 1)]).toMatchObject({ zone: null, built: false })
  expect(c.cells[at(5, 2)].road).toBe(false)
})

test('a road cell listed twice is paid for once, and roads already there stay as they were', () => {
  const p = plan({ cells: [at(5, 4), at(6, 4)] }, { cells: [at(6, 4), at(0, 2)] })
  expect(impact(city, p)).toMatchObject({ cost: 40, weeklyUpkeep: 4 })
  const c = build(city, p)
  expect(c.money).toBe(city.money - 40)
  expect(c.cells[at(0, 2)].by).toBe('start')
})

test.each(Object.keys(AREAS) as Area[])('%s starts healthy, and its first plan works', (area) => {
  const c = createCity(area)
  expect(stats(c).balance).toBeGreaterThan(0)
  const p = SCRIPTS[area].plan(c)
  expect(p.steps.every((s) => s.cells.length > 0 && s.cells.every((i) => i >= 0 && i < c.cells.length))).toBe(true)
  const after = apply(c, p, [], 'agent')
  expect(after.error).toBeUndefined()
  // Whatever it zones can be reached, so it will grow.
  for (const s of p.steps) if (s.kind === 'zone') for (const i of s.cells) {
    expect(after.city.cells[i].zone).toBe(s.zone)
    expect(touchesRoad(after.city, i)).toBe(true)
  }
  expect(SCRIPTS[area].done(impact(c, p))).not.toMatch(/NaN|undefined/)
})

test('the agent is told which place it is in, in that place\'s own words', async () => {
  const farm = createCity('farmland')
  const history: Anthropic.MessageParam[] = []
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(callTool('get_city', {})).mockResolvedValue(done()))
  await runTurn(history, 'x', { getCity: () => farm, setCity() {}, signal: new AbortController().signal, emit() {} })
  const text = String((history[2].content as Anthropic.ToolResultBlockParam[])[0].content)
  expect(text).toContain('This is Farmland')
  expect(text).toContain('i (ind) fields')
})
