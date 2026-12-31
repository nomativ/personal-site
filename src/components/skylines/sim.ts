// A small, deterministic city for the skylines-mcp demo.
// Pure functions only: no React, no randomness outside the seeded RNG.

/** The places a visitor can switch between. */
export type Area = 'town' | 'downtown' | 'farmland'
export type Zone = 'resLow' | 'resHigh' | 'com' | 'ind'
export type Builder = 'start' | 'player' | 'agent'

export interface Cell {
  road: boolean
  zone: Zone | null
  built: boolean
  by: Builder
  hood: number // neighborhood index
}

export interface City {
  area: Area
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

interface ZoneInfo { name: string; people: number; jobs: number; tax: number }

const TOWN: Record<Zone, ZoneInfo> = {
  resLow: { name: 'small houses', people: 4, jobs: 0, tax: 6 },
  resHigh: { name: 'apartments', people: 24, jobs: 0, tax: 30 },
  com: { name: 'shops', people: 0, jobs: 6, tax: 12 },
  ind: { name: 'industry', people: 0, jobs: 10, tax: 14 },
}

/** The same four zones mean something different in each place. */
export const AREAS: Record<Area, { name: string; about: string; zones: Record<Zone, ZoneInfo> }> = {
  town: { name: 'Town', about: 'a quiet small town with a shop street', zones: TOWN },
  downtown: {
    name: 'Downtown',
    about: 'a dense city center of towers around a park',
    zones: {
      resLow: { name: 'brownstones', people: 8, jobs: 0, tax: 10 },
      resHigh: { name: 'apartment towers', people: 48, jobs: 0, tax: 48 },
      com: { name: 'office buildings', people: 0, jobs: 24, tax: 34 },
      ind: { name: 'workshops', people: 0, jobs: 10, tax: 14 },
    },
  },
  farmland: {
    name: 'Farmland',
    about: 'open farm country with a few houses on a country lane',
    zones: {
      ...TOWN,
      resLow: { ...TOWN.resLow, name: 'farmhouses' },
      com: { ...TOWN.com, name: 'farm shops' },
      ind: { name: 'fields', people: 0, jobs: 2, tax: 5 },
    },
  },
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

const HOODS = ['North-west', 'North-east', 'South-west', 'South-east']

/** An empty map with the given roads, split into quarters. */
function layout(area: Area, w: number, h: number, seed: number, road: (x: number, y: number) => boolean): City {
  const cells: Cell[] = Array.from({ length: w * h }, (_, i) => {
    const x = i % w
    const y = Math.floor(i / w)
    return { road: road(x, y), zone: null, built: false, by: 'start', hood: (y >= h / 2 ? 2 : 0) + (x >= w / 2 ? 1 : 0) }
  })
  return { area, w, h, cells, money: 18000, week: 1, seed, hoods: HOODS }
}

/** The starting city for a place. */
export function createCity(area: Area = 'town', seed = 7): City {
  if (area === 'downtown') return downtown(seed)
  if (area === 'farmland') return farmland(seed)
  return town(seed)
}

/** Houses around a shop street, with a few workshops at the edge. */
function town(seed: number): City {
  const c = layout('town', 16, 10, seed, (x, y) => y === 2 || y === 6 || x === 3 || x === 9)
  const r = rng(seed)
  c.cells.forEach((cell, i) => {
    if (cell.road || !touchesRoad(c, i)) return
    const { x, y } = xy(c, i)
    if (x >= 13 && y === 7) cell.zone = 'ind'
    else if ((y === 5 || y === 7) && x >= 4 && x <= 12) cell.zone = 'com'
    else cell.zone = 'resLow'
    cell.built = r() < (cell.zone === 'resLow' ? 0.85 : 0.75)
  })
  return c
}

/** Blocks of towers, tallest in the middle, around a park. */
function downtown(seed: number): City {
  const c = layout('downtown', 15, 11, seed, (x, y) => y === 3 || y === 7 || x === 3 || x === 7 || x === 11)
  const r = rng(seed)
  c.cells.forEach((cell, i) => {
    if (cell.road) return
    const { x, y } = xy(c, i)
    if (x > 7 && x < 11 && y > 3 && y < 7) return // the park
    if (x > 3 && x < 11) cell.zone = y > 7 && x < 7 ? 'resHigh' : 'com'
    else cell.zone = y > 7 || (x < 3 && y < 3) ? 'resLow' : r() < 0.55 ? 'resHigh' : 'com'
    // Lots inside a block can't grow later, so they start out built.
    cell.built = !touchesRoad(c, i) || r() < 0.93
  })
  return c
}

/** Fields along a country lane, a hamlet at the crossing, an orchard and a pond. */
function farmland(seed: number): City {
  const c = layout('farmland', 16, 11, seed, (x, y) => y === 5 || x === 4 || (x === 11 && y > 5))
  const houses = ['3,4', '5,4', '3,6', '5,6', '10,6', '12,6']
  const shops = ['6,4', '12,4']
  c.cells.forEach((cell, i) => {
    if (cell.road) return
    const { x, y } = xy(c, i)
    if ((x > 11 && y < 3) || (x < 3 && y > 7)) return // pond meadow, orchard
    const at = `${x},${y}`
    cell.zone = houses.includes(at) ? 'resLow' : shops.includes(at) ? 'com' : 'ind'
    cell.built = true
  })
  return c
}

export function stats(c: City): Stats {
  const info = AREAS[c.area].zones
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
    population += buildings[z] * info[z].people
    jobs += buildings[z] * info[z].jobs
    income += buildings[z] * info[z].tax
  }
  const upkeep = BASE_UPKEEP + roads * ROAD_UPKEEP
  const comJobs = buildings.com * info.com.jobs
  const indJobs = buildings.ind * info.ind.jobs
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
  const info = AREAS[c.area].zones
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
    people += lost[z] * info[z].people
    weeklyTaxLost += lost[z] * info[z].tax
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
    if (cell.zone === 'resLow' && cell.built) out[cell.hood].push(i)
  })
  return out
}

/** A short text view of the city, for the live agent. */
export function describe(c: City): string {
  const s = stats(c)
  const { zones } = AREAS[c.area]
  return [
    `Week ${c.week}. Money ${c.money}, ${s.balance >= 0 ? '+' : ''}${s.balance} a week.`,
    `Population ${s.population}, jobs ${s.jobs}.`,
    `Buildings: ${(Object.keys(zones) as Zone[]).map((z) => `${s.buildings[z]} ${zones[z].name}`).join(', ')}.`,
    `Demand: homes ${s.demand.res.toFixed(2)}, ${zones.com.name} ${s.demand.com.toFixed(2)}, ${zones.ind.name} ${s.demand.ind.toFixed(2)}.`,
  ].join('\n')
}
