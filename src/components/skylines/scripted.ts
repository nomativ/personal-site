// The scripted first turn, taken from a real Rockdale session on the phone.
// The player's ask is real; every number in the replies is counted by the sim.
import { City, Plan, houseLotsByHood, xy } from './sim'

export const FIRST_ASK =
  "Find areas with small houses that could take apartments. Don't do a bunch, I like the low density. Maybe 10% per neighborhood."

export const WORK_STEPS = ['Reading the city', 'Checking each neighborhood', 'Counting what would go']

/** About 10% of each neighborhood's houses, picked as one tight cluster per neighborhood. */
export function apartmentsPlan(c: City): Plan {
  const steps = houseLotsByHood(c).map((lots, hood) => {
    const take = Math.max(1, Math.round(lots.length * 0.1))
    const cx = lots.reduce((a, i) => a + xy(c, i).x, 0) / lots.length
    const cy = lots.reduce((a, i) => a + xy(c, i).y, 0) / lots.length
    const picked = [...lots]
      .sort((a, b) => dist(c, a, cx, cy) - dist(c, b, cx, cy))
      .slice(0, take)
    return {
      item: hood + 1,
      label: `${c.hoods[hood]}: ${picked.length} ${picked.length === 1 ? "lot" : "lots"}`,
      kind: 'zone' as const,
      zone: 'resHigh' as const,
      cells: picked,
      optional: true,
    }
  })
  return { id: 'apartments-1', title: 'Apartments on about 10% of each neighborhood', steps }
}

function dist(c: City, i: number, cx: number, cy: number) {
  const p = xy(c, i)
  return (p.x - cx) ** 2 + (p.y - cy) ** 2
}

export const REPLY_BEFORE_CARD =
  "Here's a plan. Each neighborhood is its own step, so you can leave any of them out. The houses come down when the game runs, and the lots stay empty until apartments grow."
