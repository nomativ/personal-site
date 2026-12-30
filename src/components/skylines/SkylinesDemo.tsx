import { useEffect, useMemo, useRef, useState } from 'react'
import {
  City, Plan, Zone, ZONE_INFO, apply, createCity, impact, stats, tick, xy,
} from './sim'
import { FIRST_ASK, REPLY_BEFORE_CARD, WORK_STEPS, apartmentsPlan } from './scripted'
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

export default function SkylinesDemo() {
  const [city, setCityState] = useState<City>(() => createCity())
  const cityRef = useRef(city)
  const setCity = (c: City) => {
    cityRef.current = c
    setCityState(c)
  }
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [phase, setPhase] = useState<Phase>('intro')
  const [step, setStep] = useState(0)
  const [status, setStatus] = useState('')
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

  function startScripted() {
    say('player', FIRST_ASK)
    setPhase('working')
    setStep(0)
    WORK_STEPS.forEach((_, i) => {
      timers.current.push(window.setTimeout(() => setStep(i), i * 900))
    })
    timers.current.push(
      window.setTimeout(() => {
        const p = apartmentsPlan(cityRef.current)
        setPlan(p)
        setLeftOut([])
        say('agent', REPLY_BEFORE_CARD, p.id)
        setPhase('card')
      }, WORK_STEPS.length * 900),
    )
  }

  function stop() {
    timers.current.forEach(clearTimeout)
    timers.current = []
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
      answerRef.current?.({ accepted: false })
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
      `about ${done.weeklyTaxLost} a week less in taxes until new buildings grow.`
    if (answerRef.current) {
      answerRef.current({ accepted: true, leftOut, result })
      answerRef.current = null
      return
    }
    earlierRef.current = `Earlier, the visitor asked: "${FIRST_ASK}" You offered a plan to rezone small houses as apartments, and they accepted it. ${result}`
    say(
      'agent',
      `Done. ${done.lostTotal} small houses are rezoned for apartments (about ${done.people} people move out first). ` +
        `Taxes drop by about ${done.weeklyTaxLost} a week until apartments grow. Run a week to watch it fill, or ask me for something.`,
    )
    setPhase('live')
  }

  function reject() {
    say('system', 'You rejected the plan.')
    setPlan(null)
    if (answerRef.current) {
      answerRef.current({ accepted: false })
      answerRef.current = null
      return
    }
    earlierRef.current = `Earlier, the visitor asked: "${FIRST_ASK}" You offered a plan to rezone small houses as apartments, and they rejected it.`
    say('agent', "Okay, nothing changed. Tell me what should be different, or ask for something else.")
    setPhase('live')
  }

  async function send() {
    const text = draft.trim()
    if (!text || phase !== 'live' || turns >= VISITOR_TURNS) return
    setDraft('')
    setTurns((t) => t + 1)
    say('player', text)
    setPhase('thinking')
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const prefix = earlierRef.current ? `(${earlierRef.current})\n\n` : ''
    earlierRef.current = ''
    try {
      await runTurn(historyRef.current, prefix + text, {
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
    } catch {
      if (!ctrl.signal.aborted) say('system', "The agent couldn't answer just now. Try again.")
    }
    if (!ctrl.signal.aborted) setPhase('live')
    setStatus('')
  }

  function runWeek() {
    setCity(tick(cityRef.current))
  }

  function startOver() {
    timers.current.forEach(clearTimeout)
    abortRef.current?.abort()
    answerRef.current = null
    historyRef.current = []
    earlierRef.current = ''
    setCity(createCity())
    setMsgs([])
    setPlan(null)
    setTurns(0)
    setPhase('intro')
  }

  const toggle = (item: number) =>
    setLeftOut((l) => (l.includes(item) ? l.filter((x) => x !== item) : [...l, item]))

  const busy = phase === 'working' || phase === 'thinking'
  const cardOpen = plan !== null
  const statusLine = phase === 'working' ? `Step ${step + 1} of ${WORK_STEPS.length}: ${WORK_STEPS[step]}` : status

  return (
    <div className="flex w-full flex-col gap-4 text-white lg:flex-row">
      <div className="flex flex-col gap-3">
        <Hud city={city} balance={s.balance} population={s.population} />
        <CityMap city={city} build={im?.cells.build ?? []} remove={im?.cells.remove ?? []} workAt={busy || cardOpen ? plan : null} />
        <div className="flex gap-2">
          <button
            className="rounded-md bg-white/10 px-3 py-1.5 text-sm hover:bg-white/20 disabled:opacity-40"
            onClick={runWeek}
            disabled={busy}
          >
            Run a week
          </button>
          <button className="rounded-md bg-white/10 px-3 py-1.5 text-sm hover:bg-white/20" onClick={startOver}>
            Start over
          </button>
        </div>
      </div>

      <div className="flex min-h-[420px] w-full flex-col rounded-xl bg-white/5 lg:w-[360px]">
        <div ref={listRef} className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
          {msgs.map((m) => (
            <div key={m.id} className="flex flex-col gap-2">
              <Bubble from={m.from} text={m.text} />
              {m.card && plan && plan.id === m.card && im && (
                <PlanCard plan={plan} leftOut={leftOut} toggle={toggle} impact={im} onAccept={accept} onReject={reject} />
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

        <div className="border-t border-white/10 p-3">
          {(phase === 'intro' || phase === 'stopped') && (
            <button
              className="w-full rounded-lg bg-white/10 p-2 text-left text-sm hover:bg-white/20"
              onClick={startScripted}
            >
              {FIRST_ASK}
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

function Hud({ city, balance, population }: { city: City; balance: number; population: number }) {
  return (
    <div className="flex gap-4 text-sm">
      <span>Week {city.week}</span>
      <span>Money {city.money.toLocaleString()}</span>
      <span className={balance < 0 ? 'text-red-300' : 'text-green-300'}>
        {balance >= 0 ? '+' : ''}{balance.toLocaleString()} a week
      </span>
      <span>Population {population.toLocaleString()}</span>
    </div>
  )
}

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
  plan, leftOut, toggle, impact: im, onAccept, onReject,
}: {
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
          .map((z) => `${im.lost[z]} ${ZONE_INFO[z].name}`)
          .join(', ') + ` (about ${im.people} people live there)`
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
        <dd>{im.weeklyTaxLost > 0 ? `about ${im.weeklyTaxLost} less in taxes until new buildings fill up` : 'no change'}</dd>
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
