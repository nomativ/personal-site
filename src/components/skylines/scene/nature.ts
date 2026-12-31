// The ground each place stands on, and everything that grows there.
import * as THREE from 'three'
import { Area, City, idx, xy } from '../sim'
import { Builder, LEAF, Rand, grassTuft, pick, rand, vary, wildflower } from './models'
import { CORNER, halfSize, inside, outerZone } from './outskirts'
import { DIRS, isRoad, worldX, worldZ } from './streets'

/** How far from the middle small things grow. Farther out, nobody could make them out. */
const nearSize = (c: City) => ({ x: c.w / 2 + 7, z: c.h / 2 + 7 })

/** Meadow color: slow drifts from deep green to sunlit yellow-green. */
function grassColor(x: number, z: number): THREE.Color {
  const n = Math.sin(x * 0.55 + 1) * Math.cos(z * 0.48) * 0.5 + Math.sin(x * 1.3 + z * 1.1) * 0.25
  return new THREE.Color().setHSL(0.222 - n * 0.022, 0.47 + n * 0.04, 0.42 + n * 0.04)
}

/** The meadow everything stands on. Its rim is never seen: the land has faded out before it. */
export function landGeometry(c: City): THREE.BufferGeometry {
  const half = halfSize(c)
  const pos: number[] = []
  const col: number[] = []
  const put = (p: THREE.Vector3, k: THREE.Color) => {
    pos.push(p.x, p.y, p.z)
    col.push(k.r, k.g, k.b)
  }
  // Pulls a point outside the rounded edge back onto it.
  const clamp = (x: number, z: number) => {
    const cx = half.x - CORNER
    const cz = half.z - CORNER
    const dx = Math.abs(x) - cx
    const dz = Math.abs(z) - cz
    if (dx <= 0 || dz <= 0) return [x, z]
    const n = Math.hypot(dx, dz)
    if (n <= CORNER) return [x, z]
    return [Math.sign(x) * (cx + (dx / n) * CORNER), Math.sign(z) * (cz + (dz / n) * CORNER)]
  }
  const step = 0.5
  for (let x = -half.x; x < half.x - 1e-6; x += step)
    for (let z = -half.z; z < half.z - 1e-6; z += step) {
      const corner = (a: number, b: number) => {
        const [px, pz] = clamp(x + a * step, z + b * step)
        return new THREE.Vector3(px, -0.004, pz)
      }
      for (const [a, b] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]]) {
        const p = corner(a, b)
        put(p, grassColor(p.x, p.z))
      }
    }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.computeVertexNormals()
  return g
}

/** A few boulders in the grass. */
export function rocks(c: City): THREE.BufferGeometry {
  const r = rand(19)
  const b = new Builder()
  const half = nearSize(c)
  for (let k = 0; k < 110; k++) {
    const x = (r() - 0.5) * 2 * half.x
    const z = (r() - 0.5) * 2 * half.z
    if (inside(c, x, z) < 0.25 || !meadow(c, x, z)) continue
    b.blob(0.03 + r() * 0.05, x, 0.012, z, vary(r, '#b3aa9a', 0.05), 0.65)
  }
  return b.build()
}

function meadow(c: City, x: number, z: number): boolean {
  const cx = Math.round(x + (c.w - 1) / 2)
  const cy = Math.round(z + (c.h - 1) / 2)
  if (isRoad(c, cx, cy)) return false
  if (cx < 0 || cy < 0 || cx >= c.w || cy >= c.h) return !outerZone(c, cx, cy)
  return !c.cells[idx(c, cx, cy)].zone
}

// ---- Set pieces -------------------------------------------------------------

/** Cells that hold a pond or a fountain, for as long as nobody builds there. */
const POND: Partial<Record<Area, [number, number][]>> = {
  town: [[5, 4], [6, 4], [7, 4]],
  farmland: [[13, 1], [14, 1]],
}
const PLAZA: [number, number] = [9, 5]

function pondOf(c: City) {
  const cells = POND[c.area]
  if (!cells || cells.some(([x, y]) => c.cells[idx(c, x, y)].road || c.cells[idx(c, x, y)].zone)) return null
  const xs = cells.map(([x]) => worldX(c, x))
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: worldZ(c, cells[0][1]), a: cells.length / 2 - 0.12, b: c.area === 'farmland' ? 0.62 : 0.4 }
}

const hasPlaza = (c: City) => {
  if (c.area !== 'downtown') return false
  const cell = c.cells[idx(c, ...PLAZA)]
  return !cell.road && !cell.zone
}

/** Still water with a wavy bank. Null where there is none. */
export function pondGeometry(c: City): THREE.BufferGeometry | null {
  const p = pondOf(c)
  if (!p) return null
  const shape = (k: number) => Array.from({ length: 48 }, (_, i) => {
    const t = (i / 48) * Math.PI * 2
    const w = k * (1 + Math.sin(t * 3 + 1) * 0.05 + Math.sin(t * 5) * 0.03)
    return new THREE.Vector2(Math.cos(t) * p.a * w, Math.sin(t) * p.b * w)
  })
  return new THREE.ShapeGeometry(new THREE.Shape(shape(1))).rotateX(-Math.PI / 2).translate(p.x, 0.012, p.z)
}

/** Banks, reeds, lilies, benches and the fountain. */
export function setPieces(c: City): THREE.BufferGeometry | null {
  const r = rand(29)
  const b = new Builder()
  let any = false
  const p = pondOf(c)
  if (p) {
    any = true
    for (let i = 0; i < 40; i++) {
      const t = (i / 40) * Math.PI * 2 + r() * 0.1
      const x = p.x + Math.cos(t) * p.a * 1.04
      const z = p.z + Math.sin(t) * p.b * 1.06
      b.at(0, 0, 0).blob(0.028 + r() * 0.025, x, 0.008, z, vary(r, '#b8ad98', 0.06), 0.6)
      if (r() < 0.45) b.tuft(r, x, z, 0.12 + r() * 0.05, '#5f8038', '#a8bd62')
    }
    for (let i = 0; i < 9; i++) {
      const t = r() * 6.28
      const k = 0.3 + r() * 0.5
      const x = p.x + Math.cos(t) * p.a * k
      const z = p.z + Math.sin(t) * p.b * k
      b.cyl(0.032, 0.032, 0.004, x, 0.014, z, vary(r, '#7f9f4a', 0.06), 9)
      if (r() < 0.5) b.blob(0.012, x, 0.024, z, '#f6c9d2')
    }
  }
  if (hasPlaza(c)) {
    any = true
    const X = worldX(c, PLAZA[0])
    const Z = worldZ(c, PLAZA[1])
    b.at(X, 0, Z).cyl(0.72, 0.72, 0.012, 0, 0, 0, '#d6cab2', 32)
    for (const [dx, dz] of DIRS) b.box(dx ? 0.9 : 0.2, 0.01, dz ? 0.9 : 0.2, dx * 1.05, 0, dz * 1.05, '#d6cab2')
    b.cyl(0.36, 0.38, 0.06, 0, 0.012, 0, '#c2b7a2', 24).cyl(0.31, 0.31, 0.062, 0, 0.014, 0, '#7fb4bf', 24)
    b.cyl(0.05, 0.07, 0.16, 0, 0.06, 0, '#c2b7a2', 12).cyl(0.15, 0.06, 0.03, 0, 0.2, 0, '#c2b7a2', 16).cyl(0.13, 0.13, 0.032, 0, 0.202, 0, '#9ccbd2', 16)
    b.leaves(r, 60, [0, 0.27, 0], [0.09, 0.07, 0.09], 0.012, '#cfe8ea', '#ffffff')
    for (let i = 0; i < 8; i++) bench(b, X + Math.cos(i * 0.785 + 0.39) * 0.58, Z + Math.sin(i * 0.785 + 0.39) * 0.58, Math.atan2(-Math.cos(i * 0.785 + 0.39), -Math.sin(i * 0.785 + 0.39)))
  }
  // A bench on each small green in a built-up place.
  if (c.area !== 'farmland')
    c.cells.forEach((cell, i) => {
      if (cell.zone || cell.road || cell.by !== 'agent') return
      any = true
      const { x, y } = xy(c, i)
      bench(b, worldX(c, x), worldZ(c, y) + 0.12, 0)
    })
  return any ? b.build() : null
}

function bench(b: Builder, x: number, z: number, turn: number) {
  b.at(x, 0.01, z, turn).box(0.17, 0.01, 0.045, 0, 0.04, 0, '#b0835a').box(0.17, 0.035, 0.01, 0, 0.055, -0.025, '#b0835a')
  for (const s of [-1, 1]) b.box(0.01, 0.045, 0.045, s * 0.07, 0, 0, '#5d625f')
}

// ---- Plants -----------------------------------------------------------------

/** Clumps spread through an egg-shaped crown. */
function clumps(r: Rand, n: number, y: number, wide: number, tall: number, size: number): [number, number, number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const v = 1 - (2 * (i + 0.5)) / n
    const ring = Math.sqrt(1 - v * v)
    const t = i * 2.39996
    return [Math.cos(t) * ring * wide, y + v * tall, Math.sin(t) * ring * wide, size * (0.85 + r() * 0.35)]
  })
}

// Crowns are pale; each tree brings its own color.
const DARK = '#8b9a78'
const LIGHT = '#ffffff'

function trunk(b: Builder, r: Rand, h: number, thick: number, color: string, limbs: number) {
  b.cyl(thick * 0.6, thick, h, 0, 0, 0, color, 7)
  for (let i = 0; i < limbs; i++) {
    const t = (i / limbs) * 6.28 + r()
    b.beam([0, h * 0.7, 0], [Math.cos(t) * 0.07, h * 1.25, Math.sin(t) * 0.07], thick * 0.55, color)
  }
}

/** A broad, billowing shade tree. */
function shadeTree(seed: number, detail: number) {
  const r = rand(seed + 40)
  const b = new Builder()
  trunk(b, r, 0.15, 0.026, '#7d5f45', 4)
  return b.crown(r, [...clumps(r, 9, 0.29, 0.1, 0.07, 0.07), [0, 0.33, 0, 0.09]], Math.round(170 * detail), 0.0135 / Math.sqrt(detail), DARK, LIGHT).build()
}

/** A slim birch with a pale trunk. */
function birch(detail: number) {
  const r = rand(51)
  const b = new Builder()
  trunk(b, r, 0.2, 0.013, '#e9e1d0', 3)
  for (let i = 0; i < 5; i++) b.box(0.02, 0.005, 0.02, 0, 0.03 + i * 0.03, 0, '#6b5f52')
  return b.crown(r, clumps(r, 7, 0.32, 0.055, 0.12, 0.05), Math.round(130 * detail), 0.0115 / Math.sqrt(detail), DARK, LIGHT).build()
}

function cypress(detail: number) {
  const r = rand(52)
  const b = new Builder()
  trunk(b, r, 0.07, 0.016, '#7d5f45', 0)
  const stack = Array.from({ length: 7 }, (_, i): [number, number, number, number] => [0, 0.1 + i * 0.062, 0, 0.062 * (1 - (i / 7) ** 2 * 0.75)])
  return b.crown(r, stack, Math.round(110 * detail), 0.0115 / Math.sqrt(detail), DARK, LIGHT).build()
}

/** A small round fruit tree, for orchards and blossom. */
function fruitTree(detail: number) {
  const r = rand(53)
  const b = new Builder()
  trunk(b, r, 0.1, 0.016, '#7d5f45', 3)
  b.crown(r, clumps(r, 6, 0.19, 0.06, 0.045, 0.055), Math.round(140 * detail), 0.012 / Math.sqrt(detail), DARK, LIGHT)
  return b.build()
}

interface Spot { x: number; z: number; s: number; color: THREE.Color }

/** Everything that grows where nothing is built: trees, grass and wildflowers. */
export function plants(c: City, trees: THREE.Material, grass: THREE.Material, small: boolean): THREE.InstancedMesh[] {
  const out: THREE.InstancedMesh[] = []
  const r = rand(5)
  const half = halfSize(c)
  const near = nearSize(c)
  const m = new THREE.Matrix4()
  const size = new THREE.Vector3()
  const grow = (g: THREE.BufferGeometry, spots: Spot[], material: THREE.Material, shadow: boolean) => {
    if (!spots.length) return g.dispose()
    const mesh = new THREE.InstancedMesh(g, material, spots.length)
    spots.forEach((s, k) => {
      m.makeRotationY(r() * 6.28).scale(size.set(s.s, s.s * (0.9 + r() * 0.22), s.s)).setPosition(s.x, 0, s.z)
      mesh.setMatrixAt(k, m)
      mesh.setColorAt(k, s.color)
    })
    mesh.castShadow = shadow
    mesh.receiveShadow = true
    out.push(mesh)
  }
  const pond = pondOf(c)
  const wet = (x: number, z: number, k: number) => pond !== null && Math.hypot((x - pond.x) / (pond.a * k), (z - pond.z) / (pond.b * k)) < 1
  const plaza = hasPlaza(c)
  const paved = (x: number, z: number, room: number) => plaza && Math.hypot(x - worldX(c, PLAZA[0]), z - worldZ(c, PLAZA[1])) < 0.72 + room
  const free = (x: number, z: number, room = 0) => inside(c, x, z) > 0.06 + room && meadow(c, x, z) && !wet(x, z, 1.05 + room) && !paved(x, z, room)

  const color = new THREE.Color()
  const leafy = () => {
    const kind = r()
    if (kind < 0.07) return color.setHSL(0.08 + r() * 0.04, 0.66, 0.56).clone() // turning gold
    return color.setHSL(0.2 + r() * 0.085, 0.4 + r() * 0.16, 0.4 + r() * 0.12).clone()
  }
  const blossom = () => color.setHSL(0.965 + r() * 0.03, 0.7, 0.82).clone()
  const kinds: Record<'shade' | 'shade2' | 'birch' | 'cypress' | 'fruit', Spot[]> = { shade: [], shade2: [], birch: [], cypress: [], fruit: [] }
  const far: Spot[] = []
  const tree = (x: number, z: number, s: number) => {
    if (Math.abs(x) > near.x || Math.abs(z) > near.z) return far.push({ x, z, s: s * 1.1, color: leafy() })
    const k = r()
    if (k < 0.1) kinds.fruit.push({ x, z, s: s * 1.1, color: blossom() })
    else if (k < 0.24) kinds.birch.push({ x, z, s, color: color.setHSL(0.18 + r() * 0.05, 0.5, 0.52).clone() })
    else if (k < 0.36) kinds.cypress.push({ x, z, s, color: color.setHSL(0.27 + r() * 0.05, 0.34, 0.34 + r() * 0.06).clone() })
    else kinds[k < 0.7 ? 'shade' : 'shade2'].push({ x, z, s, color: leafy() })
  }

  c.cells.forEach((cell, i) => {
    const { x, y } = xy(c, i)
    const X = worldX(c, x)
    const Z = worldZ(c, y)
    if (cell.road) {
      if (c.area === 'farmland') return
      DIRS.forEach(([dx, dy]) => {
        if (!isRoad(c, x + dx, y + dy) && (x + y) % 2 !== 0 && r() < 0.6) kinds.shade.push({ x: X + dx * 0.42, z: Z + dy * 0.42, s: 0.75 + r() * 0.25, color: leafy() })
      })
      return
    }
    if (cell.zone) return
    if (c.area === 'farmland' && x < 3 && y > 7) {
      // The orchard, in rows.
      for (const ox of [-0.25, 0.25]) for (const oz of [-0.25, 0.25]) kinds.fruit.push({ x: X + ox, z: Z + oz, s: 1.05 + r() * 0.2, color: r() < 0.35 ? blossom() : color.setHSL(0.24 + r() * 0.04, 0.42, 0.42).clone() })
      return
    }
    const n = c.area === 'town' ? 3 : 2
    for (let k = 0; k < n; k++) {
      const tx = X + (r() - 0.5) * 0.9
      const tz = Z + (r() - 0.5) * 0.9
      if (free(tx, tz, 0.08)) tree(tx, tz, 1.15 + r() * 0.7)
    }
  })
  // Little woods all around.
  for (let k = 0; k < 2200; k++) {
    const x = (r() - 0.5) * 2 * half.x
    const z = (r() - 0.5) * 2 * half.z
    const edge = Math.abs(x) > c.w / 2 || Math.abs(z) > c.h / 2
    if (!edge || !free(x, z, 0.12) || Math.sin(x * 0.9 + 1) + Math.cos(z * 1.1 + x * 0.3) < -0.7) continue
    tree(x, z, 1.15 + r() * 0.85)
  }
  const detail = small ? 0.4 : 1
  grow(shadeTree(1, detail), kinds.shade, trees, true)
  grow(shadeTree(2, detail), kinds.shade2, trees, true)
  grow(birch(detail), kinds.birch, trees, true)
  grow(cypress(detail), kinds.cypress, trees, true)
  grow(fruitTree(detail), kinds.fruit, trees, true)
  grow(shadeTree(3, 0.25), far, trees, true)

  // Undergrowth, so woods and greens don't end in bare trunks.
  const shrubs: Spot[] = []
  for (let k = 0; k < 1300; k++) {
    const x = (r() - 0.5) * 2 * near.x
    const z = (r() - 0.5) * 2 * near.z
    if (free(x, z, 0.05) && r() < 0.5) shrubs.push({ x, z, s: 0.7 + r() * 0.9, color: new THREE.Color(pick(r, LEAF)).multiplyScalar(1.5) })
  }
  const s = rand(54)
  grow(new Builder().crown(s, clumps(s, 4, 0.03, 0.03, 0.01, 0.034), Math.round(60 * detail), 0.011 / Math.sqrt(detail), DARK, LIGHT).build(), shrubs, trees, false)

  // Grass in tiles, so what is off screen is skipped.
  const tile = 6
  const per = small ? 40 : 150
  for (let tx = -near.x; tx < near.x; tx += tile)
    for (let tz = -near.z; tz < near.z; tz += tile) {
      const spots: Spot[] = []
      for (let k = 0; k < tile * tile * per; k++) {
        const x = tx + r() * tile
        const z = tz + r() * tile
        if (free(x, z)) spots.push({ x, z, s: 0.6 + r() * 0.7, color: grassColor(x, z).offsetHSL((r() - 0.5) * 0.025, 0.07, r() * 0.05) })
      }
      grow(grassTuft(rand(tx * 31 + tz * 7 + 900), 4, 0.075, '#a4a87e', '#e4eabf'), spots, grass, false)
    }

  // Wildflowers in drifts of one color.
  const petals = ['#fff6e4', '#f4b3c4', '#ffd767', '#bfa6e6', '#ee8b72']
  const blooms: Spot[] = []
  for (let d = 0; d < (small ? 110 : 300); d++) {
    const x = (r() - 0.5) * 2 * near.x
    const z = (r() - 0.5) * 2 * near.z
    const petal = new THREE.Color(pick(r, petals))
    for (let k = 0; k < 14; k++) {
      const fx = x + (r() + r() - 1) * 0.5
      const fz = z + (r() + r() - 1) * 0.5
      if (free(fx, fz)) blooms.push({ x: fx, z: fz, s: 0.9 + r() * 0.7, color: petal })
    }
  }
  grow(wildflower(), blooms, grass, false)
  return out
}
