// Where lamplight falls at night, seen from above, as one soft texture over the whole land.
// Every surface looks itself up in it, so walls, trees and cars catch the light as they stand.
import * as THREE from 'three'
import { City, idx } from '../sim'
import { halfSize, outerZone } from './outskirts'
import { REACH, lampSpots, worldX, worldZ } from './streets'

const SHARP = 8 // texture pixels per cell
const LAMP = new THREE.Color('#ffab5e').multiplyScalar(1.7)
const WINDOWS = new THREE.Color('#ffa261').multiplyScalar(0.24) // what spills out of a lit building

export function lampMap(c: City): THREE.DataTexture {
  const half = halfSize(c)
  const w = Math.round(half.x * 2 * SHARP)
  const h = Math.round(half.z * 2 * SHARP)
  const sum = new Float32Array(w * h * 3)
  const shine = (x: number, z: number, reach: number, color: THREE.Color) => {
    const px = (x + half.x) * SHARP
    const pz = (z + half.z) * SHARP
    const r = reach * SHARP
    for (let j = Math.max(0, Math.floor(pz - r)); j < Math.min(h, pz + r); j++)
      for (let i = Math.max(0, Math.floor(px - r)); i < Math.min(w, px + r); i++) {
        const near = 1 - ((i + 0.5 - px) ** 2 + (j + 0.5 - pz) ** 2) / (r * r)
        if (near <= 0) continue
        const n3 = near * near * near
        const k = n3 * n3 * n3 + n3 * 0.07 // a bright heart and a long, faint tail
        const at = (j * w + i) * 3
        sum[at] += color.r * k
        sum[at + 1] += color.g * k
        sum[at + 2] += color.b * k
      }
  }
  if (c.area !== 'farmland') for (const { x, z } of lampSpots(c)) shine(x, z, 2.1, LAMP)
  for (let y = -REACH; y < c.h + REACH; y++)
    for (let x = -REACH; x < c.w + REACH; x++) {
      const onMap = x >= 0 && y >= 0 && x < c.w && y < c.h
      const cell = onMap ? c.cells[idx(c, x, y)] : null
      const zone = cell ? cell.built && cell.zone : outerZone(c, x, y)
      if (zone && !(c.area === 'farmland' && zone === 'ind')) shine(worldX(c, x), worldZ(c, y), 1.5, WINDOWS)
    }
  const data = new Uint16Array(w * h * 4)
  for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) data[i * 4 + k] = THREE.DataUtils.toHalfFloat(sum[i * 3 + k])
  const map = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType)
  map.minFilter = map.magFilter = THREE.LinearFilter
  map.needsUpdate = true
  return map
}
