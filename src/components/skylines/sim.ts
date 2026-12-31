// A small, deterministic city for the skylines-mcp demo.
// Pure functions only: no React, no randomness outside the seeded RNG.

export type Zone = 'resLow' | 'resHigh' | 'com' | 'ind'
export type Builder = 'start' | 'player' | 'agent'

export interface Cell {
  road: boolean
  zone: Zone | null
  built: boolean
  by: Builder
  hood: number // neighborhood index, -1 for none
}

export interface City {
  w: number
  h: number
  cells: Cell[]
  money: number
  week: number
  seed: number
  hoods: string[]
}

export interface Stats {
  population: number
  jobs: number
  buildings: Record<Zone, number>
  income: number
  upkeep: number
  balance: number
  demand: Record<'res' | 'com' | 'ind', number>
}

export type StepKind = 'road' | 'zone' | 'bulldoze'

export interface PlanStep {
  item: number
  label: string
  kind: StepKind
  cells: number[]
  zone?: Zone
  optional?: boolean
}

export interface Plan {
  id: string
  title: string
  steps: PlanStep[]
}

export interface Impact {
  cost: number
  lost: Record<Zone, number>
  lostTotal: number
  people: number
  weeklyTaxLost: number
  /** Change in weekly road upkeep: more for new roads, less for removed ones. */
  weeklyUpkeep: number
  cells: { build: number[]; remove: number[] }
}

export const ZONE_INFO: Record<Zone, { name: string; people: number; jobs: number; tax: number }> = {
  resLow: { name: 'small houses', people: 4, jobs: 0, tax: 6 },
  resHigh: { name: 'apartments', people: 24, jobs: 0, tax: 30 },
  com: { name: 'shops', people: 0, jobs: 6, tax: 12 },
  ind: { name: 'industry', people: 0, jobs: 10, tax: 14 },
}

export const ROAD_COST = 20 // per cell
export const ROAD_UPKEEP = 2 // per cell per week
export const BASE_UPKEEP = 120 // services, per week

export const idx = (c: City, x: number, y: number) => y * c.w + x
export const xy = (c: City, i: number) => ({ x: i % c.w, y: Math.floor(i / c.w) })

/** Repeatable random numbers: the same seed always gives the same run. */
export function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function neighbors(c: City, i: number): number[] {
  const { x, y } = xy(c, i)
  const out: number[] = []
  if (x > 0) out.push(i - 1)
  if (x < c.w - 1) out.push(i + 1)
  if (y > 0) out.push(i - c.w)
  if (y < c.h - 1) out.push(i + c.w)
  return out
}

export const touchesRoad = (c: City, i: number) => neighbors(c, i).some((n) => c.cells[n].road)

export function clone(c: City): City {
  return { ...c, cells: c.cells.map((x) => ({ ...x })), hoods: [...c.hoods] }
}

/** The starting city: a road grid with four neighborhoods, a shop street and industry. */
export function createCity(seed = 7): City {
  const w = 20
  const h = 14
  const cells: Cell[] = Array.from({ length: w * h }, () => ({
    road: false, zone: null, built: false, by: 'start', hood: -1,
  }))
  const c: City = { w, h, cells, money: 18000, week: 1, seed, hoods: ['North-west', 'North-east', 'South-west', 'South-east'] }
  const roadRows = [2, 6, 10]
  const roadCols = [3, 9, 15]
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (roadRows.includes(y) || roadCols.includes(x)) cells[idx(c, x, y)].road = true
  const r = rng(seed)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const cell = cells[idx(c, x, y)]
      if (cell.road || !touchesRoad(c, idx(c, x, y))) continue
      const east = x > 9
      const south = y > 6
      cell.hood = (south ? 2 : 0) + (east ? 1 : 0)
      if (x >= 16) cell.zone = 'ind'
      else if (y === 5 || y === 7) cell.zone = x <= 2 ? 'resLow' : 'com'
      else cell.zone = 'resLow'
      cell.built = r() < (cell.zone === 'resLow' ? 0.85 : 0.7)
    }
  return c
}

export function stats(c: City): Stats {
  const buildings: Record<Zone, number> = { resLow: 0, resHigh: 0, com: 0, ind: 0 }
  let roads = 0
  for (const cell of c.cells) {
    if (cell.road) roads++
    if (cell.zone && cell.built) buildings[cell.zone]++
  }
  let population = 0
  let jobs = 0
  let income = 0
  for (const z of Object.keys(buildings) as Zone[]) {
    population += buildings[z] * ZONE_INFO[z].people
    jobs += buildings[z] * ZONE_INFO[z].jobs
    income += buildings[z] * ZONE_INFO[z].tax
  }
  const upkeep = BASE_UPKEEP + roads * ROAD_UPKEEP
  const comJobs = buildings.com * ZONE_INFO.com.jobs
  const indJobs = buildings.ind * ZONE_INFO.ind.jobs
  const demand = {
    res: clamp((jobs * 1.2 - population) / Math.max(40, population * 0.2)),
    com: clamp((population * 0.3 - comJobs) / Math.max(20, comJobs * 0.5)),
    ind: clamp((population * 0.45 - indJobs) / Math.max(20, indJobs * 0.5)),
  }
  return { population, jobs, buildings, income, upkeep, balance: income - upkeep, demand }
}

const clamp = (v: number) => Math.max(-1, Math.min(1, v))

const demandKey = (z: Zone) => (z === 'resLow' || z === 'resHigh' ? 'res' : z)

/** One week: collect taxes, pay upkeep, grow buildings on zoned lots that touch a road. */
export function tick(c: City): City {
  const next = clone(c)
  const s = stats(next)
  next.money += s.balance
  next.week += 1
  const r = rng(next.seed * 1000 + next.week)
  for (let i = 0; i < next.cells.length; i++) {
    const cell = next.cells[i]
    if (!cell.zone || cell.built || cell.road || !touchesRoad(next, i)) continue
    const d = s.demand[demandKey(cell.zone)]
    if (r() < 0.25 + 0.5 * Math.max(0, d)) cell.built = true
  }
  return next
}

/** What a plan would do, counted from the city itself. Nothing changes. */
export function impact(c: City, plan: Plan, leftOut: number[] = []): Impact {
  const lost: Record<Zone, number> = { resLow: 0, resHigh: 0, com: 0, ind: 0 }
  const build = new Set<number>()
  const remove = new Set<number>()
  const newRoads = new Set<number>()
  const goneRoads = new Set<number>()
  for (const step of plan.steps) {
    if (leftOut.includes(step.item)) continue
    for (const i of step.cells) {
      const cell = c.cells[i]
      const goes =
        cell.built && cell.zone &&
        (step.kind === 'bulldoze' || step.kind === 'road' || (step.kind === 'zone' && step.zone !== cell.zone))
      if (goes && !remove.has(i)) {
        remove.add(i)
        lost[cell.zone!]++
      }
      if (step.kind === 'road' && !cell.road) newRoads.add(i)
      if (step.kind === 'bulldoze' && cell.road) goneRoads.add(i)
      if (step.kind !== 'bulldoze') build.add(i)
    }
  }
  let people = 0
  let weeklyTaxLost = 0
  for (const z of Object.keys(lost) as Zone[]) {
    people += lost[z] * ZONE_INFO[z].people
    weeklyTaxLost += lost[z] * ZONE_INFO[z].tax
  }
  const lostTotal = Object.values(lost).reduce((a, b) => a + b, 0)
  const cost = newRoads.size * ROAD_COST
  const weeklyUpkeep = (newRoads.size - goneRoads.size) * ROAD_UPKEEP
  return { cost, lost, lostTotal, people, weeklyTaxLost, weeklyUpkeep, cells: { build: [...build], remove: [...remove] } }
}

/** Carry out the accepted steps. Refuses when the city can't pay. */
export function apply(c: City, plan: Plan, leftOut: number[], by: Builder): { city: City; error?: string } {
  const im = impact(c, plan, leftOut)
  if (im.cost > c.money) return { city: c, error: `It costs ${im.cost} and there is only ${c.money}.` }
  const next = clone(c)
  next.money -= im.cost
  for (const step of plan.steps) {
    if (leftOut.includes(step.item)) continue
    for (const i of step.cells) {
      const cell = next.cells[i]
      if (step.kind === 'road') {
        if (!cell.road) Object.assign(cell, { road: true, zone: null, built: false, by })
      } else if (step.kind === 'bulldoze') Object.assign(cell, { road: false, zone: null, built: false, by })
      else if (step.kind === 'zone' && step.zone && !cell.road) {
        if (cell.zone !== step.zone) cell.built = false
        Object.assign(cell, { zone: step.zone, by })
      }
    }
  }
  return { city: next }
}

/** Every built small-house lot, grouped by neighborhood. */
export function houseLotsByHood(c: City): number[][] {
  const out: number[][] = c.hoods.map(() => [])
  c.cells.forEach((cell, i) => {
    if (cell.zone === 'resLow' && cell.built && cell.hood >= 0) out[cell.hood].push(i)
  })
  return out
}

/** A short text view of the city, for the live agent. */
export function describe(c: City): string {
  const s = stats(c)
  return [
    `Week ${c.week}. Money ${c.money}, ${s.balance >= 0 ? '+' : ''}${s.balance} a week.`,
    `Population ${s.population}, jobs ${s.jobs}.`,
    `Buildings: ${s.buildings.resLow} small houses, ${s.buildings.resHigh} apartments, ${s.buildings.com} shops, ${s.buildings.ind} industry.`,
    `Demand: homes ${s.demand.res.toFixed(2)}, shops ${s.demand.com.toFixed(2)}, industry ${s.demand.ind.toFixed(2)}.`,
  ].join('\n')
}
