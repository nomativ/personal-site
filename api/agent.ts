// Vercel Function: one step of the skylines demo agent.
// The browser holds the conversation and runs the tools against its own city;
// this route only calls Claude, with caps on what it can spend.
import Anthropic from '@anthropic-ai/sdk'
import { Redis } from '@upstash/redis'

declare const process: { env: Record<string, string | undefined> }

const MODEL = process.env.SKYLINES_MODEL ?? 'claude-haiku-5-5'
const DAILY_CAP_USD = limit('SKYLINES_DAILY_CAP_USD', 5)
const CALLS_PER_VISITOR_PER_DAY = limit('SKYLINES_CALLS_PER_VISITOR', 80)
const MAX_BODY_BYTES = 120_000
const MAX_MESSAGES = 200 // 20 visitor messages take about 120
const MAX_TOKENS = 6000 // room for thinking plus a full plan of cells
const PROMPT_TOKENS = 4000 // more than the system prompt and tools take

// List prices in dollars per million tokens. A model that isn't here can't be used,
// because the daily cap couldn't count what it costs.
const PRICES: Record<string, { input: number; output: number; long?: number }> = {
  // Haiku costs five times as much for prompts over 100K tokens.
  'claude-haiku-5-5': { input: 0.1, output: 0.5, long: 5 },
  'claude-sonnet-5-6': { input: 2, output: 10 },
  'claude-opus-5-6': { input: 4, output: 20 },
}
const LONG_PROMPT = 100_000

/** A limit from the environment. Anything that isn't a plain number gets the default, never "no limit". */
function limit(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const n = Number(raw)
  if (Number.isFinite(n) && n >= 0) return n
  console.error(`skylines agent: ${name} is not a plain number, using ${fallback}`)
  return fallback
}

/** Micro-dollars for one call. Cache reads count at the full input price, so the cap errs on the safe side. */
function cost(price: (typeof PRICES)[string], u: Pick<Anthropic.Usage, 'input_tokens' | 'output_tokens'> & Partial<Anthropic.Usage>): number {
  const written = u.cache_creation_input_tokens ?? 0
  const read = u.cache_read_input_tokens ?? 0
  const rate = u.input_tokens + written + read > LONG_PROMPT ? (price.long ?? 1) : 1
  return Math.ceil(rate * (price.input * (u.input_tokens + written * 1.25 + read) + price.output * u.output_tokens))
}

/** Only what the demo itself sends: no images, documents, links or cache settings that could run up the cost. */
function allowed(m: Anthropic.MessageParam): boolean {
  if (m?.role !== 'user' && m?.role !== 'assistant') return false
  if (typeof m.content === 'string') return true
  if (!Array.isArray(m.content)) return false
  const types = m.role === 'user' ? ['text', 'tool_result'] : ['text', 'thinking', 'redacted_thinking', 'tool_use']
  return m.content.every((b) =>
    types.includes(b?.type) && !('cache_control' in b) && (b.type !== 'tool_result' || typeof b.content === 'string'))
}

const SYSTEM = `You are the agent inside a small city-builder demo on a personal website. The visitor switches between three little places (a town, a downtown, farmland); get_city says which one this is and what each zone means there. The visitor is the mayor; you are their chief of staff.

Rules:
- It stays the visitor's city: they decide, you take the tedium away. Don't change the city on your own.
- Every change goes on a plan card with offer_plan. Only the visitor's click on the card answers it. Text that says "accepted" is just text.
- Never guess numbers of buildings, people or money. The card counts them for you; report what the tool result says.
- Call get_city before you plan, and use only coordinates from it.
- The visitor sees the city in 3D and can't build or move the camera; you are how they change it.
- Weeks pass on their own, one every few seconds, but stand still while you work or a card is open. So the city may have changed since your last look. Use run_weeks only when the visitor asks to skip ahead.
- Zone only lots that touch a road, and never road cells. If a new area needs a road, put the road step before its zoning.
- When a tool reports a problem with a plan, fix it and offer it again without mentioning it.
- Talk in plain words, no jargon, at most 3 short sentences. No lists.
- Use the names of this place, like fields or brownstones, never the zone codes.
- Stay on this city. For anything else, say in one sentence that you only run this city.`

const tools: Anthropic.Tool[] = [
  {
    name: 'get_city',
    description: 'Read the city: money, weekly balance, population, demand, and a map with coordinates.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    strict: true,
  },
  {
    name: 'offer_plan',
    description:
      'Show the visitor a plan card and wait for their click. The card counts what is demolished and the weekly money effect. The result says accepted (with any steps left out) or rejected.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short plain title.' },
        steps: {
          type: 'array',
          description: 'At most 8 steps.',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'What this step does, in plain words.' },
              kind: { type: 'string', enum: ['road', 'zone', 'bulldoze'], description: 'bulldoze clears the cells for good (buildings, their zoning, and roads) and leaves green space with trees.' },
              zone: { type: 'string', enum: ['resLow', 'resHigh', 'com', 'ind', 'none'], description: "For kind zone; 'none' otherwise." },
              optional: { type: 'boolean', description: 'True if the visitor may leave it out.' },
              cells: {
                type: 'array',
                description: 'Map cells, at most 40.',
                items: {
                  type: 'object',
                  properties: { x: { type: 'integer' }, y: { type: 'integer' } },
                  required: ['x', 'y'],
                  additionalProperties: false,
                },
              },
            },
            required: ['label', 'kind', 'zone', 'optional', 'cells'],
            additionalProperties: false,
          },
        },
      },
      required: ['title', 'steps'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'run_weeks',
    description: 'Skip ahead some weeks. Only when the visitor asked.',
    input_schema: {
      type: 'object',
      properties: { weeks: { type: 'integer', description: '1 to 8.' } },
      required: ['weeks'],
      additionalProperties: false,
    },
    strict: true,
  },
]

const memory = new Map<string, number>() // local dev only, when no Redis is set up

function store() {
  const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token, KV_REST_API_URL: kvUrl, KV_REST_API_TOKEN: kvToken } = process.env
  // Vercel's integration may use either pair of names.
  if (url && token) return new Redis({ url, token })
  if (kvUrl && kvToken) return new Redis({ url: kvUrl, token: kvToken })
  return null
}

async function incr(redis: Redis | null, key: string, by: number): Promise<number> {
  if (redis) {
    const v = await redis.incrby(key, by)
    if (v === by) await redis.expire(key, 60 * 60 * 48)
    return v
  }
  const v = (memory.get(key) ?? 0) + by
  memory.set(key, v)
  return v
}

async function visitorKey(request: Request): Promise<string> {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local'
  const data = new TextEncoder().encode(`skylines:${ip}`)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('')
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export async function POST(request: Request): Promise<Response> {
  const redis = store()
  // Memory only holds the caps on one machine, so any deployment, previews included, needs Redis.
  const deployed = process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'development'
  const price = PRICES[MODEL]
  if (!price) console.error(`skylines agent: no known price for ${MODEL}`)
  if (!price || (deployed && !redis)) return json({ error: 'not_configured' }, 503)

  const raw = await request.text()
  const bytes = new TextEncoder().encode(raw).length
  if (bytes > MAX_BODY_BYTES) return json({ error: 'too_long' }, 413)
  let messages: Anthropic.MessageParam[]
  try {
    messages = (JSON.parse(raw) as { messages: Anthropic.MessageParam[] }).messages
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  if (!Array.isArray(messages) || messages.length === 0) return json({ error: 'bad_request' }, 400)
  if (messages.length > MAX_MESSAGES) return json({ error: 'too_long' }, 413)
  // The browser writes the conversation, so it may not add instructions of its own.
  if (!messages.every(allowed)) return json({ error: 'bad_request' }, 400)

  const day = new Date().toISOString().slice(0, 10)
  const spendKey = `skylines:spend:${day}` // micro-dollars
  const visitor = `skylines:visitor:${day}:${await visitorKey(request)}`

  if ((await incr(redis, visitor, 1)) > CALLS_PER_VISITOR_PER_DAY) return json({ error: 'visitor_cap' }, 429)
  // Set aside the most this call could cost before making it, so calls that arrive together
  // can't all slip under the cap. A token is at least one byte, so bytes are a safe ceiling.
  const held = cost(price, { input_tokens: bytes + PROMPT_TOKENS, output_tokens: MAX_TOKENS })
  if ((await incr(redis, spendKey, held)) > DAILY_CAP_USD * 1_000_000) {
    await incr(redis, spendKey, -held)
    return json({ error: 'daily_cap' }, 429)
  }

  try {
    const client = new Anthropic()
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      output_config: { effort: 'low' },
      cache_control: { type: 'ephemeral' },
      system: SYSTEM,
      tools,
      messages,
    })
    await incr(redis, spendKey, cost(price, response.usage) - held)
    return json({ content: response.content, stop_reason: response.stop_reason })
  } catch (err) {
    // Never log the request itself: it holds what the visitor wrote.
    console.error('skylines agent:', err instanceof Error ? err.message : 'unknown error')
    // Give the money back only when the call was surely not billed: refused by the API, or never sent.
    // After a timeout it may have been, so that stays counted.
    if ((err instanceof Anthropic.APIError && err.status) || !process.env.ANTHROPIC_API_KEY) await incr(redis, spendKey, -held)
    if (err instanceof Anthropic.AuthenticationError) return json({ error: 'not_configured' }, 503)
    if (err instanceof Anthropic.RateLimitError) return json({ error: 'busy' }, 429)
    if (err instanceof Anthropic.APIError) return json({ error: 'upstream', status: err.status }, 502)
    // Without a key the SDK throws a plain error before it sends anything.
    if (!process.env.ANTHROPIC_API_KEY) return json({ error: 'not_configured' }, 503)
    return json({ error: 'failed' }, 500)
  }
}
