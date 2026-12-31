// What lies past the map: more of the same place, running off into the haze.
// It is only scenery. The sim, the stats and the agent know nothing about it.
import * as THREE from 'three'
import { City, Zone } from '../sim'
import { rand } from './models'
import type { ModelLibrary } from './places'
import { DIRS, REACH, isRoad, worldX, worldZ } from './streets'

export const CORNER = 11

export const halfSize = (c: City) => ({ x: c.w / 2 + REACH, z: c.h / 2 + REACH })

/** How far inside the land's rounded edge a point is. Negative is outside. */
export function inside(c: City, x: number, z: number): number {
  const half = halfSize(c)
  const dx = Math.abs(x) - (half.x - CORNER)
  const dz = Math.abs(z) - (half.z - CORNER)
  return CORNER - Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) - Math.min(Math.max(dx, dz), 0)
}

/** How many cells past the map a cell is. 0 is on the map. */
const past = (c: City, x: number, y: number) => Math.max(0, -x, -y, x - c.w + 1, y - c.h + 1)

const seedAt = (x: number, y: number) => (x + 100) * 211 + (y + 100) * 17

/** What stands on a cell past the map, or null for open land. */
export function outerZone(c: City, x: number, y: number): Zone | null {
  const out = past(c, x, y)
  if (!out || isRoad(c, x, y)) return null
  const roll = rand(seedAt(x, y))()
  const onRoad = DIRS.some(([dx, dy]) => isRoad(c, x + dx, y + dy))
  if (c.area === 'farmland') return onRoad && roll < 0.05 ? 'resLow' : roll < 0.8 ? 'ind' : null
  if (c.area === 'downtown') return roll < 0.07 ? null : roll < 0.4 ? 'com' : roll < 0.72 ? 'resHigh' : 'resLow'
  // The town thins out into woods and meadow.
  if (!onRoad || roll > 0.9 - out * 0.035) return null
  return roll < 0.05 ? 'com' : 'resLow'
}

/** Buildings and fields past the map, one instanced mesh per model. */
export function outskirts(c: City, models: ModelLibrary, material: THREE.Material): THREE.InstancedMesh[] {
  const spots = new Map<THREE.BufferGeometry, THREE.Matrix4[]>()
  for (let y = -REACH; y < c.h + REACH; y++)
    for (let x = -REACH; x < c.w + REACH; x++) {
      const zone = outerZone(c, x, y)
      if (!zone || inside(c, worldX(c, x), worldZ(c, y)) < 1) continue
      const ways = DIRS.filter(([dx, dy]) => isRoad(c, x + dx, y + dy))
      const g = models.pick(c, x, y, seedAt(x, y), ways.length > 0, zone)
      const [dx, dy] = ways[seedAt(x, y) % (ways.length || 1)] ?? [0, 1]
      const m = new THREE.Matrix4().makeRotationY(g.userData.fixed ? 0 : Math.atan2(dx, dy)).setPosition(worldX(c, x), 0, worldZ(c, y))
      spots.set(g, [...(spots.get(g) ?? []), m])
    }
  return [...spots].map(([g, at]) => {
    const mesh = new THREE.InstancedMesh(g, material, at.length)
    at.forEach((m, i) => mesh.setMatrixAt(i, m))
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  })
}
