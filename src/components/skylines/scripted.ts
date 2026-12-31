// The first turn in each place, played without the live agent.
// Every number in the replies is counted by the sim.
import { Area, City, Impact, Plan, PlanStep, houseLotsByHood, idx, touchesRoad, xy } from './sim'

/** How long the camera stays with each neighborhood while the agent checks it. */
export const HOOD_MS = 2000

export const WORK_STEPS: { label: string; ms: number; hoods?: boolean }[] = [
  { label: 'Reading the city', ms: 1800 },
  { label: 'Checking each neighborhood', ms: HOOD_MS * 4, hoods: true },
  { label: 'Counting what would go', ms: 1400 },
]

interface Script {
  ask: string
  plan: (c: City) => Plan
  beforeCard: string
  done: (im: Impact) => string
}

export const SCRIPTS: Record<Area, Script> = {
  // Taken from a real Rockdale session on the phone.
  town: {
    ask: "Find areas with small houses that could take apartments. Don't do a bunch, I like the low density. Maybe 10% per neighborhood.",
    plan: apartmentsPlan,
    beforeCard:
      "Here's a plan. Each neighborhood is its own step, so you can leave any of them out. The houses come down when you accept, and the apartments go up over the next few weeks.",
    done: (im) =>
      `Done. ${im.lostTotal} small houses are rezoned for apartments (about ${im.people} people move out first). ` +
      `Taxes drop by about ${im.weeklyTaxLost} a week until apartments grow. Watch them go up, or ask me for something.`,
  },
  // Placeholder asks for the two newer places.
  downtown: {
    ask: 'It feels a bit crowded down here. Could we swap a few buildings for little parks, one in each corner?',
    plan: parksPlan,
    beforeCard:
      "Here's a plan with one small park in each quarter. I picked the lots that move the fewest people. Leave out any corner you'd rather keep.",
    done: (im) =>
      `Done. ${im.lostTotal} buildings made way for parks (about ${im.people} people moved). ` +
      `That's about ${im.weeklyTaxLost} a week less in taxes. Take a look, or ask me for something.`,
  },
  farmland: {
    ask: 'A few families want to move out here. Add a short lane with some farmhouses, but keep most of the fields.',
    plan: lanePlan,
    beforeCard:
      "Here's a plan: a short lane off the main road, with farmhouses along it. The farm shop is optional. Only the fields under them go.",
    done: (im) =>
      `Done. The lane is in, and it took ${im.lostTotal} fields. ` +
      'The farmhouses go up over the next few weeks. Watch them, or ask me for something.',
  },
}

/** About 10% of each neighborhood's houses, picked as one tight cluster per neighborhood. */
function apartmentsPlan(c: City): Plan {
  const steps = houseLotsByHood(c).map((lots, hood) => {
    const take = Math.max(1, Math.round(lots.length * 0.1))
    const cx = lots.reduce((a, i) => a + xy(c, i).x, 0) / lots.length
    const cy = lots.reduce((a, i) => a + xy(c, i).y, 0) / lots.length
    const picked = [...lots]
      .sort((a, b) => dist(c, a, cx, cy) - dist(c, b, cx, cy))
      .slice(0, take)
    return {
      item: hood + 1,
      label: `${c.hoods[hood]}: ${picked.length} ${picked.length === 1 ? 'lot' : 'lots'}`,
      kind: 'zone' as const,
      zone: 'resHigh' as const,
      cells: picked,
      optional: true,
    }
  })
  return { id: 'apartments-1', title: 'Apartments on about 10% of each neighborhood', steps }
}

/** One built lot per quarter becomes green space: offices first, since nobody lives there. */
function parksPlan(c: City): Plan {
  const rank = { com: 0, ind: 0, resLow: 1, resHigh: 2 }
  const steps = c.hoods.map((name, hood): PlanStep => {
    const lots = c.cells.flatMap((cell, i) => (cell.hood === hood && cell.zone && cell.built && touchesRoad(c, i) ? [i] : []))
    // Toward the outer corners, away from the park that's already there.
    const cx = hood % 2 ? c.w - 2.5 : 1.5
    const cy = hood > 1 ? c.h - 2.5 : 1.5
    lots.sort((a, b) => rank[c.cells[a].zone!] - rank[c.cells[b].zone!] || dist(c, a, cx, cy) - dist(c, b, cx, cy))
    return { item: hood + 1, label: `${name}: 1 small park`, kind: 'bulldoze', cells: lots.slice(0, 1), optional: true }
  })
  return { id: 'parks-1', title: 'A small park in each quarter', steps }
}

/** A lane up into the north fields. */
function lanePlan(c: City): Plan {
  const at = (...cells: [number, number][]) => cells.map(([x, y]) => idx(c, x, y))
  return {
    id: 'lane-1',
    title: 'A short lane with farmhouses',
    steps: [
      { item: 1, label: 'Lane into the north fields', kind: 'road', cells: at([8, 4], [8, 3], [8, 2]) },
      { item: 2, label: '4 farmhouses along it', kind: 'zone', zone: 'resLow', cells: at([7, 3], [9, 3], [7, 2], [9, 2]), optional: true },
      { item: 3, label: 'A farm shop on the corner', kind: 'zone', zone: 'com', cells: at([9, 4]), optional: true },
    ],
  }
}

function dist(c: City, i: number, cx: number, cy: number) {
  const p = xy(c, i)
  return (p.x - cx) ** 2 + (p.y - cy) ** 2
}
