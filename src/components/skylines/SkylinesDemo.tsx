import { useEffect, useMemo, useRef, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import City3D from './City3D'
import SoundButton from './SoundButton'
import {
  AREAS, Area, City, Plan, Zone, apply, createCity, impact, stats, tick, xy,
} from './sim'
import { HOOD_MS, SCRIPTS, WORK_STEPS } from './scripted'
import { runTurn, type PlanAnswer } from './live'
import type Anthropic from '@anthropic-ai/sdk'

type From = 'player' | 'agent' | 'system'
interface Msg { id: number; from: From; text: string; card?: string }
type Phase = 'intro' | 'working' | 'card' | 'stopped' | 'live' | 'thinking'

const CELL = 26
const ZONE_FILL: Record<Zone, string> = {
  resLow: '#7fbf7f',
  resHigh: '#3f8f5f',
  com: '#6fa8dc',
  ind: '#d9a94f',
}

let nextId = 1
const VISITOR_TURNS = 20
const WEEK_MS = 4000
const QUIET_MS = 3000 // just the town, before the chat appears
const TYPE_MS = 3000 // the first ask, typing itself
const ENDING_MS = 9000 // the last caption, while the first new buildings go up
const CHAT_WIDTH = 360 // the chat covers this much of the view on wide screens
const NOTHING: number[] = []

/** What a place looked like when the visitor left it, so coming back picks up there. */
interface Saved { city: City; msgs: Msg[]; phase: Phase; plan: Plan | null; leftOut: number[]; history: Anthropic.MessageParam[]; earlier: string }

export default function SkylinesDemo() {
  const [city, setCityState] = useState<City>(() => createCity())
  const cityRef = useRef(city)
  const setCity = (c: City) => {
    cityRef.current = c
    setCityState(c)
  }
  const saved = useRef<Partial<Record<Area, Saved>>>({})
  const script = SCRIPTS[city.area]
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [phase, setPhase] = useState<Phase>('intro')
  const [step, setStep] = useState(0)
  const [status, setStatus] = useState('')
  const [hood, setHood] = useState(-1)
  const wide = useWide()
  const [night, setNight] = useState(false)
  const [ready, setReady] = useState(false)
  const [shown, setShown] = useState(false)
  // The first turn plays itself, with captions, until the visitor takes over.
  const [guided, setGuided] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [typed, setTyped] = useState<number | null>(null)
  const chatRef = useRef<HTMLDivElement>(null)
  const [chatHeight, setChatHeight] = useState(0)

  useEffect(() => {
    if (!chatRef.current) return
    const size = new ResizeObserver(([e]) => setChatHeight(Math.round(e.borderBoxSize[0].blockSize)))
    size.observe(chatRef.current)
    return () => size.disconnect()
  }, [])
  const [plan, setPlan] = useState<Plan | null>(null)
  const [leftOut, setLeftOut] = useState<number[]>([])
  const [draft, setDraft] = useState('')
  const [turns, setTurns] = useState(0)
  const timers = useRef<number[]>([])
  const listRef = useRef<HTMLDivElement>(null)
  const answerRef = useRef<((a: PlanAnswer) => void) | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const historyRef = useRef<Anthropic.MessageParam[]>([])
  const earlierRef = useRef('')
  const turnRef = useRef<Promise<void>>(Promise.resolve())

  const s = useMemo(() => stats(city), [city])
  const im = useMemo(() => (plan ? impact(city, plan, leftOut) : null), [city, plan, leftOut])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [msgs, phase])
  useEffect(() => () => {
    timers.current.forEach(clearTimeout)
    abortRef.current?.abort()
  }, [])

  const say = (from: From, text: string, card?: string) =>
    setMsgs((m) => [...m, { id: nextId++, from, text, card }])

  const later = (ms: number, run: () => void) => timers.current.push(window.setTimeout(run, ms))

  /** The town is on screen. */
  function open() {
    if (ready) return // it opens again for every place visited
    setReady(true)
    if (!guided) return later(500, () => setShown(true))
    setTyped(0)
    later(QUIET_MS, () => setShown(true))
    for (let i = 1; i <= script.ask.length; i++) later(QUIET_MS + 700 + (i / script.ask.length) * TYPE_MS, () => setTyped(i))
    later(QUIET_MS + TYPE_MS + 1200, startScripted)
  }

  /** The visitor does something of their own: the captions leave, and nothing more starts by itself. */
  function takeOver() {
    timers.current.forEach(clearTimeout)
    timers.current = []
    setGuided(false)
    setTyped(null)
  }

  function startScripted() {
    setTyped(null)
    say('player', script.ask)
    setPhase('working')
    setStep(0)
    setHood(-1)
    let at = 0
    WORK_STEPS.forEach((w, i) => {
      later(at, () => {
        setStep(i)
        setHood(-1)
      })
      if (w.hoods) cityRef.current.hoods.forEach((_, h) => later(at + h * HOOD_MS, () => setHood(h)))
      at += w.ms
    })
    later(at, () => {
      const p = script.plan(cityRef.current)
      setPlan(p)
      setLeftOut([])
      say('agent', script.beforeCard, p.id)
      setPhase('card')
    })
  }

  function stop() {
    takeOver()
    say('system', 'You pressed Stop.')
    if (phase === 'thinking') {
      abortRef.current?.abort()
      setPlan(null)
      answerRef.current = null
      say('agent', 'Stopped. Anything already built stays; nothing else will change.')
      setPhase('live')
      return
    }
    say('agent', 'Stopped. Nothing in the city changed.')
    setPhase('stopped')
  }

  function accept() {
    if (!plan) return
    const res = apply(cityRef.current, plan, leftOut, 'agent')
    if (res.error) {
      say('agent', `I couldn't build it: ${res.error}`)
      answerRef.current?.({ accepted: false, problem: res.error })
      answerRef.current = null
      setPlan(null)
      return
    }
    const done = impact(cityRef.current, plan, leftOut)
    say('system', 'You accepted the plan.')
    setCity(res.city)
    setPlan(null)
    const result =
      `Built. Cost ${done.cost}. ${done.lostTotal} buildings went (about ${done.people} people), ` +
      `Each week: ${weekly(done)}.`
    if (answerRef.current) {
      answerRef.current({ accepted: true, leftOut, result })
      answerRef.current = null
      return
    }
    earlierRef.current = `Earlier, the visitor asked: "${script.ask}" You offered a plan ("${plan.title}"), and they accepted it. ${result}`
    say('agent', script.done(done))
    setPhase('live')
    if (guided) later(ENDING_MS, () => setGuided(false))
  }

  function reject() {
    takeOver()
    say('system', 'You rejected the plan.')
    const title = plan?.title
    setPlan(null)
    if (answerRef.current) {
      answerRef.current({ accepted: false })
      answerRef.current = null
      return
    }
    earlierRef.current = `Earlier, the visitor asked: "${script.ask}" You offered a plan ("${title}"), and they rejected it.`
    say('agent', "Okay, nothing changed. Tell me what should be different, or ask for something else.")
    setPhase('live')
  }

  async function send() {
    const text = draft.trim()
    if (!text || phase !== 'live' || turns >= VISITOR_TURNS) return
    takeOver()
    setDraft('')
    setTurns((t) => t + 1)
    say('player', text)
    setPhase('thinking')
    const ctrl = new AbortController()
    abortRef.current = ctrl
    // A turn that was just stopped may still be writing its last result to the history.
    await turnRef.current
    if (ctrl.signal.aborted) return
    const history = historyRef.current
    const message = (earlierRef.current ? `(${earlierRef.current})\n\n` : '') + text
    try {
      const turn = runTurn(history, message, {
        getCity: () => cityRef.current,
        setCity,
        signal: ctrl.signal,
        emit: (e) => {
          if (e.type === 'text') say('agent', e.text)
          else if (e.type === 'status') setStatus(e.text)
          else if (e.type === 'error') say('system', e.text)
          else if (e.type === 'plan') {
            answerRef.current = e.answer
            setLeftOut([])
            setPlan(e.plan)
            say('agent', 'Here is the plan. Nothing changes until you answer the card.', e.plan.id)
          }
        },
      })
      turnRef.current = turn.catch(() => {})
      await turn
    } catch {
      if (!ctrl.signal.aborted) say('system', "The agent couldn't answer just now. Try again.")
    }
    // What happened before the live chat is told once, by a message that got through.
    if (history === historyRef.current && history.some((m) => m.content === message)) earlierRef.current = ''
    if (abortRef.current !== ctrl) return
    if (!ctrl.signal.aborted) setPhase('live')
    setStatus('')
  }

  function startOver() {
    takeOver()
    abortRef.current?.abort()
    answerRef.current = null
    historyRef.current = []
    earlierRef.current = ''
    setCity(createCity(city.area))
    setMsgs([])
    setPlan(null)
    setTurns(0)
    setPhase('intro')
  }

  /** Leaves this place as it is and opens another. Work in progress stops, like pressing Stop. */
  function visit(area: Area) {
    if (area === city.area) return
    takeOver()
    abortRef.current?.abort()
    answerRef.current = null
    const stopped: Msg[] = busy ? [{ id: nextId++, from: 'system', text: 'Stopped when you left. Nothing more changed.' }] : []
    saved.current[city.area] = {
      city: cityRef.current,
      msgs: [...msgs, ...stopped],
      phase: phase === 'working' ? 'stopped' : phase === 'thinking' ? 'live' : phase,
      plan: busy ? null : plan,
      leftOut,
      history: historyRef.current,
      earlier: earlierRef.current,
    }
    const back = saved.current[area]
    historyRef.current = back?.history ?? []
    earlierRef.current = back?.earlier ?? ''
    setCity(back?.city ?? createCity(area))
    setMsgs(back?.msgs ?? [])
    setPhase(back?.phase ?? 'intro')
    setPlan(back?.plan ?? null)
    setLeftOut(back?.leftOut ?? [])
    setStatus('')
    setHood(-1)
  }

  const toggle = (item: number) =>
    setLeftOut((l) => (l.includes(item) ? l.filter((x) => x !== item) : [...l, item]))

  const busy = phase === 'working' || phase === 'thinking'
  // Weeks pass on their own, and wait while the agent works or a plan is open.
  const paused = !shown || busy || plan !== null
  useEffect(() => {
    if (paused) return
    const t = window.setInterval(() => {
      if (!document.hidden) setCity(tick(cityRef.current))
    }, WEEK_MS)
    return () => clearInterval(t)
  }, [paused])
  const statusLine = phase === 'working' ? `Step ${step + 1} of ${WORK_STEPS.length}: ${WORK_STEPS[step].label}` : status

  const caption = !guided || !ready ? ''
    : !shown ? "You're the mayor."
    : phase === 'intro' ? 'Say what you want.'
    : phase === 'working' ? 'Your city manager does the legwork.'
    : phase === 'card' ? 'Nothing changes until you say so.'
    : 'Your city. Less busywork.'

  const reveal = `transition-opacity duration-[1800ms] ${shown ? 'opacity-100' : 'opacity-0'}`

  return (
    <div className="relative h-svh min-h-[560px] w-full overflow-hidden text-white">
      <div className="absolute inset-0" onPointerDown={() => ready && setShown(true)}>
        <City3D
          key={city.area}
          city={city}
          plan={plan}
          leftOut={leftOut}
          remove={im?.cells.remove ?? NOTHING}
          night={night}
          scan={phase === 'working' ? hood : null}
          inset={wide && msgs.length ? CHAT_WIDTH + 16 : 0}
          insetBottom={wide ? 0 : chatHeight + 12}
          onReady={open}
          fallback={<CityMap city={city} build={im?.cells.build ?? NOTHING} remove={im?.cells.remove ?? NOTHING} workAt={plan} />}
        />
      </div>

      <div className={`pointer-events-none absolute inset-x-4 top-4 flex items-start justify-between gap-3 ${reveal}`} inert={!shown}>
        <div className="flex flex-col items-start gap-2">
          <div className="flex items-baseline gap-3 rounded-lg bg-[#101a26]/60 px-3 py-1.5">
            <a href="/" className="pointer-events-auto text-sm text-white/70 hover:text-white">Edgar Priday</a>
            <h1 className="text-sm font-semibold">skylines-mcp</h1>
          </div>
          <div className="rounded-lg bg-[#101a26]/60 px-3 py-1.5">
            <Hud city={city} balance={s.balance} population={s.population} />
          </div>
          <AreaTabs area={city.area} onVisit={visit} />
        </div>
      </div>
      <div className="absolute top-4 right-4 flex gap-2">
        <button
          type="button"
          aria-label={night ? 'Switch to day' : 'Switch to night'}
          className="rounded-lg bg-[#101a26]/60 p-2 text-white/90 hover:bg-[#101a26]/85"
          onClick={() => setNight(!night)}
        >
          {night ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <SoundButton play={ready} night={night} />
      </div>

      <div aria-live="polite" className="pointer-events-none absolute inset-x-4 top-44 text-center lg:top-auto lg:right-[376px] lg:bottom-14">
        <AnimatePresence mode="wait">
          {caption && (
            <motion.p
              key={caption}
              className="mx-auto w-fit rounded-lg bg-[#101a26]/60 px-4 py-2 text-lg font-medium tracking-tight text-balance lg:text-3xl"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.5 }}
            >
              {caption}
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      <div
        ref={chatRef}
        inert={!shown}
        className={`absolute inset-x-3 bottom-3 flex max-h-[50svh] flex-col rounded-xl bg-[#101a26]/80 lg:left-auto lg:right-4 lg:bottom-4 lg:max-h-[calc(100svh-5.5rem)] lg:w-[360px] ${reveal}`}
      >
        {msgs.length > 0 && (
          <div className="flex justify-end border-b border-white/10 px-3 py-2">
            <button className="rounded-md bg-white/10 px-2.5 py-1 text-xs hover:bg-white/20" onClick={startOver}>
              Start over
            </button>
          </div>
        )}
        <div ref={listRef} className={`flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto ${msgs.length ? 'p-3' : ''}`}>
          {msgs.map((m) => (
            <div key={m.id} className="flex flex-col gap-2">
              <Bubble from={m.from} text={m.text} />
              {m.card && plan && plan.id === m.card && im && (
                <PlanCard area={city.area} plan={plan} leftOut={leftOut} toggle={toggle} impact={im} onAccept={accept} onReject={reject} />
              )}
            </div>
          ))}
        </div>

        {busy && (
          <div className="flex items-center justify-between border-t border-white/10 px-3 py-2 text-sm">
            <span className="text-white/70">{statusLine || 'Working'}</span>
            <button className="rounded-md bg-red-500/80 px-2.5 py-1 text-xs font-semibold hover:bg-red-500" onClick={stop}>
              Stop
            </button>
          </div>
        )}

        <div className={`p-3 ${msgs.length ? 'border-t border-white/10' : ''}`}>
          {(phase === 'intro' || phase === 'stopped') && (
            <button
              className="w-full rounded-lg bg-white/10 p-2 text-left text-sm hover:bg-white/20"
              aria-label={script.ask}
              onClick={() => {
                takeOver()
                startScripted()
              }}
            >
              {typed === null ? script.ask : (
                <>
                  {script.ask.slice(0, typed)}
                  <span className="opacity-0">{script.ask.slice(typed)}</span>
                </>
              )}
            </button>
          )}
          {(phase === 'live' || phase === 'thinking') && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void send()
              }}
            >
              <input
                className="w-full rounded-lg bg-white/10 p-2 text-sm placeholder:text-white/40 disabled:opacity-50"
                placeholder={turns >= VISITOR_TURNS ? "That's all your turns for today" : 'Ask the agent'}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                disabled={phase !== 'live' || turns >= VISITOR_TURNS}
                maxLength={400}
              />
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

/** What a plan does to the weekly money, in words. */
function weekly(im: ReturnType<typeof impact>): string {
  const parts: string[] = []
  if (im.weeklyTaxLost > 0) parts.push(`about ${im.weeklyTaxLost} less in taxes until new buildings fill up`)
  if (im.weeklyUpkeep) parts.push(`${Math.abs(im.weeklyUpkeep)} ${im.weeklyUpkeep > 0 ? 'more' : 'less'} in road upkeep`)
  return parts.join(', ') || 'no change'
}

/** Matches Tailwind's lg, where the chat sits over the city. */
function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 1024px)').matches)
  useEffect(() => {
    const q = window.matchMedia('(min-width: 1024px)')
    const on = () => setWide(q.matches)
    q.addEventListener('change', on)
    return () => q.removeEventListener('change', on)
  }, [])
  return wide
}

/** Switches between the places. Centered on wide screens, under the stats on phones. */
function AreaTabs({ area, onVisit }: { area: Area; onVisit: (a: Area) => void }) {
  return (
    <div role="group" aria-label="Choose a place" className="pointer-events-auto flex gap-1 rounded-lg bg-[#101a26]/60 p-1 text-sm lg:absolute lg:left-1/2 lg:-translate-x-1/2">
      {(Object.keys(AREAS) as Area[]).map((a) => (
        <button
          key={a}
          type="button"
          aria-pressed={a === area}
          onClick={() => onVisit(a)}
          className={`rounded-md px-3 py-1 ${a === area ? 'bg-white/20 font-semibold' : 'text-white/70 hover:bg-white/10 hover:text-white'}`}
        >
          {AREAS[a].name}
        </button>
      ))}
    </div>
  )
}

function Hud({ city, balance, population }: { city: City; balance: number; population: number }) {
  return (
    <div className="flex flex-wrap gap-x-4 text-sm">
      <span>Week {city.week}</span>
      <span>Money {city.money.toLocaleString()}</span>
      <span className={balance < 0 ? 'text-red-300' : 'text-green-300'}>
        {balance >= 0 ? '+' : ''}{balance.toLocaleString()} a week
      </span>
      <span>Population {population.toLocaleString()}</span>
    </div>
  )
}

/** The flat map, for browsers without WebGL. */
function CityMap({ city, build, remove, workAt }: { city: City; build: number[]; remove: number[]; workAt: Plan | null }) {
  const buildSet = new Set(build)
  const removeSet = new Set(remove)
  const work = workAt ? centerOf(city, workAt.steps.flatMap((st) => st.cells)) : null
  return (
    <svg
      viewBox={`0 0 ${city.w * CELL} ${city.h * CELL}`}
      className="w-full max-w-[560px] rounded-xl bg-[#1a2636]"
      role="img"
      aria-label="City map"
    >
      {city.cells.map((cell, i) => {
        const { x, y } = xy(city, i)
        const px = x * CELL
        const py = y * CELL
        if (cell.road) return <rect key={i} x={px} y={py} width={CELL} height={CELL} fill="#3a4556" />
        if (!cell.zone) return null
        return (
          <g key={i}>
            <rect
              x={px + 2} y={py + 2} width={CELL - 4} height={CELL - 4} rx={3}
              fill={cell.built ? ZONE_FILL[cell.zone] : 'transparent'}
              stroke={ZONE_FILL[cell.zone]} strokeOpacity={cell.built ? 0 : 0.6}
            />
            {removeSet.has(i) && <rect x={px + 2} y={py + 2} width={CELL - 4} height={CELL - 4} rx={3} fill="#e05050" fillOpacity={0.55} />}
            {buildSet.has(i) && !removeSet.has(i) && (
              <rect x={px + 3} y={py + 3} width={CELL - 6} height={CELL - 6} rx={3} fill="#5aa0ff" fillOpacity={0.35} stroke="#5aa0ff" strokeDasharray="3 2" />
            )}
          </g>
        )
      })}
      {work && (
        <g>
          <circle cx={work.x} cy={work.y} r={14} fill="none" stroke="#ff8c2a" strokeWidth={2} />
          <circle cx={work.x} cy={work.y} r={14} fill="none" stroke="#ff8c2a" strokeWidth={2}>
            <animate attributeName="r" from="14" to="34" dur="1.4s" repeatCount="indefinite" />
            <animate attributeName="opacity" from="0.8" to="0" dur="1.4s" repeatCount="indefinite" />
          </circle>
        </g>
      )}
    </svg>
  )
}

function centerOf(city: City, cells: number[]) {
  if (!cells.length) return null
  const pts = cells.map((i) => xy(city, i))
  return {
    x: (pts.reduce((a, p) => a + p.x, 0) / pts.length + 0.5) * CELL,
    y: (pts.reduce((a, p) => a + p.y, 0) / pts.length + 0.5) * CELL,
  }
}

function Bubble({ from, text }: { from: From; text: string }) {
  if (from === 'system') return <p className="text-center text-xs text-white/40">{text}</p>
  return (
    <p
      className={
        'max-w-[90%] rounded-lg px-3 py-2 text-sm ' +
        (from === 'player' ? 'self-end bg-blue-500/30' : 'self-start bg-white/10')
      }
    >
      {text}
    </p>
  )
}

function PlanCard({
  area, plan, leftOut, toggle, impact: im, onAccept, onReject,
}: {
  area: Area
  plan: Plan
  leftOut: number[]
  toggle: (item: number) => void
  impact: ReturnType<typeof impact>
  onAccept: () => void
  onReject: () => void
}) {
  const lostText =
    im.lostTotal === 0
      ? 'nothing'
      : (Object.keys(im.lost) as Zone[])
          .filter((z) => im.lost[z] > 0)
          .map((z) => `${im.lost[z]} ${AREAS[area].zones[z].name}`)
          .join(', ') + (im.people ? ` (about ${im.people} people live there)` : '')
  return (
    <div className="rounded-lg border border-white/15 bg-[#14202f] p-3 text-sm">
      <p className="mb-2 font-semibold">Plan: {plan.title}</p>
      <ul className="mb-3 flex flex-col gap-1">
        {plan.steps.map((st) => (
          <li key={st.item}>
            <label className="flex items-center gap-2">
              {st.optional && (
                <input type="checkbox" checked={!leftOut.includes(st.item)} onChange={() => toggle(st.item)} />
              )}
              <span className={leftOut.includes(st.item) ? 'text-white/40 line-through' : ''}>
                {st.item}. {st.label}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-white/80">
        <dt className="text-white/50">Cost</dt>
        <dd>{im.cost.toLocaleString()}</dd>
        <dt className="text-white/50">Demolishes</dt>
        <dd>{lostText}</dd>
        <dt className="text-white/50">Each week</dt>
        <dd>{weekly(im)}</dd>
      </dl>
      <div className="flex gap-2">
        <button className="rounded-md bg-blue-500 px-3 py-1.5 font-semibold hover:bg-blue-400" onClick={onAccept}>
          Accept
        </button>
        <button className="rounded-md bg-white/10 px-3 py-1.5 hover:bg-white/20" onClick={onReject}>
          Reject
        </button>
      </div>
    </div>
  )
}
