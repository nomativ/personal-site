// Every model in the city, generated in code: no downloaded assets.
// A modern small town with a soft, hand-made finish: warm paint, leafy gardens, lit windows.
// One map cell is 1 unit. The front of a building faces +z.
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { rng } from '../sim'

export type Rand = () => number
export type Tint = THREE.ColorRepresentation

export const rand = (seed: number): Rand => rng(seed * 2654435761)

export const pick = <T,>(r: Rand, list: T[]): T => list[Math.floor(r() * list.length)]

/** The same color, a little lighter, darker or warmer, so nothing looks printed. */
export function vary(r: Rand, color: Tint, by = 0.05): THREE.Color {
  return new THREE.Color(color).offsetHSL((r() - 0.5) * by * 0.35, (r() - 0.5) * by, (r() - 0.5) * by * 1.5)
}

export const GLOW = new THREE.Color('#ffc46b').multiplyScalar(2.3)
const HEADLIGHT = new THREE.Color('#fff3c4').multiplyScalar(3)
const TAILLIGHT = new THREE.Color('#d8402f').multiplyScalar(2.2)
export const LEAF = ['#6f9440', '#7fa348', '#5e8439', '#8bab4f']
const PETALS = ['#f6efe2', '#f2b8c6', '#f3cf62', '#b9a2dc', '#e8806a']
export const GRASS = '#829f45'

/** Collects colored parts and merges them into one geometry. */
export class Builder {
  private parts: THREE.BufferGeometry[] = []
  private frame = new THREE.Matrix4()

  /** Parts added after this are turned and moved with it. */
  at(x: number, y: number, z: number, turn = 0) {
    this.frame.makeRotationY(turn).setPosition(x, y, z)
    return this
  }

  /** `top` fades the color upward across the part. */
  add(source: THREE.BufferGeometry, color: Tint, local?: THREE.Matrix4, top?: Tint) {
    const g = source.index ? source.toNonIndexed() : source
    if (g !== source) source.dispose()
    g.deleteAttribute('uv')
    if (local) g.applyMatrix4(local)
    g.applyMatrix4(this.frame)
    const pos = g.getAttribute('position')
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!
    const high = new THREE.Color(top ?? color)
    const low = new THREE.Color(color)
    // Walls darken a little toward the ground.
    if (!top && max.y - min.y > 0.2) low.multiplyScalar(0.78)
    const colors = new Float32Array(pos.count * 3)
    const c = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      c.copy(low).lerp(high, (pos.getY(i) - min.y) / Math.max(1e-4, max.y - min.y))
      c.toArray(colors, i * 3)
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    this.parts.push(g)
    return this
  }

  /** A box standing on y. */
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: Tint, top?: Tint) {
    return this.add(new THREE.BoxGeometry(w, h, d), color, new THREE.Matrix4().makeTranslation(x, y + h / 2, z), top)
  }

  /** A beam between two points. */
  beam(a: [number, number, number], b: [number, number, number], thick: number, color: Tint) {
    const from = new THREE.Vector3(...a)
    const to = new THREE.Vector3(...b)
    const dir = to.clone().sub(from)
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize())
    const m = new THREE.Matrix4().compose(from.add(to).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1))
    return this.add(new THREE.BoxGeometry(thick, dir.length(), thick), color, m)
  }

  cyl(rTop: number, rBottom: number, h: number, x: number, y: number, z: number, color: Tint, sides = 10, top?: Tint) {
    return this.add(new THREE.CylinderGeometry(rTop, rBottom, h, sides), color, new THREE.Matrix4().makeTranslation(x, y + h / 2, z), top)
  }

  blob(r: number, x: number, y: number, z: number, color: Tint, squash = 1, top?: Tint) {
    return this.add(new THREE.IcosahedronGeometry(r, 1), color, new THREE.Matrix4().makeScale(1, squash, 1).setPosition(x, y, z), top)
  }

  /** Leaves on the surface of an egg shape. They are lit as one soft volume. */
  leaves(r: Rand, n: number, at: [number, number, number], size: [number, number, number], leaf: number, low: Tint, high: Tint) {
    const pos: number[] = []
    const nor: number[] = []
    const col: number[] = []
    const a = new THREE.Color(low)
    const b = new THREE.Color(high)
    const c = new THREE.Color()
    const out = new THREE.Vector3()
    const u = new THREE.Vector3()
    const v = new THREE.Vector3()
    for (let i = 0; i < n; i++) {
      const y = 1 - (2 * (i + 0.5)) / n
      const ring = Math.sqrt(1 - y * y)
      const t = i * 2.39996 + r() * 0.6
      out.set(Math.cos(t) * ring, y, Math.sin(t) * ring)
      const k = 0.86 + r() * 0.26
      const p = new THREE.Vector3(out.x * size[0] * k, out.y * size[1] * k, out.z * size[2] * k).add(new THREE.Vector3(...at))
      const tilt = out.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.9)).normalize()
      u.set(0, 1, 0).cross(tilt).normalize().applyAxisAngle(tilt, r() * 6.28)
      v.copy(tilt).cross(u)
      const s = leaf * (0.7 + r() * 0.6)
      c.copy(a).lerp(b, THREE.MathUtils.clamp(y * 0.5 + 0.5 + (r() - 0.5) * 0.35, 0, 1))
      for (const [cu, cv] of [[-1, -0.6], [1, -0.6], [0, 1.2]]) {
        pos.push(p.x + (u.x * cu + v.x * cv) * s, p.y + (u.y * cu + v.y * cv) * s, p.z + (u.z * cu + v.z * cv) * s)
        nor.push(out.x, out.y * 0.8 + 0.25, out.z)
        col.push(c.r, c.g, c.b)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    g.applyMatrix4(this.frame)
    this.parts.push(g)
    return this
  }

  /**
   * A tree crown: clumps of small rounded leaves. Light falls on the crown as a whole,
   * with each clump only slightly its own shape, which is what makes it look painted.
   */
  crown(r: Rand, clumps: [number, number, number, number][], perClump: number, leaf: number, dark: Tint, light: Tint) {
    const mid = new THREE.Vector3()
    clumps.forEach(([x, y, z]) => mid.add(new THREE.Vector3(x, y, z)))
    mid.divideScalar(clumps.length)
    const low = Math.min(...clumps.map(([, y, , s]) => y - s))
    const high = Math.max(...clumps.map(([, y, , s]) => y + s))
    const a = new THREE.Color(dark)
    const b = new THREE.Color(light)
    const c = new THREE.Color()
    const pos: number[] = []
    const nor: number[] = []
    const col: number[] = []
    for (const [x, y, z, s] of clumps) {
      const tone = (r() - 0.5) * 0.16
      this.blob(s * 0.8, x, y, z, a.clone().multiplyScalar(0.62), 0.9, a)
      for (let i = 0; i < perClump; i++) {
        const v = 1 - (2 * (i + 0.5)) / perClump
        const ring = Math.sqrt(1 - v * v)
        const t = i * 2.39996 + r()
        const out = new THREE.Vector3(Math.cos(t) * ring, v, Math.sin(t) * ring)
        const p = out.clone().multiplyScalar(s * (0.8 + r() * 0.3)).add(new THREE.Vector3(x, y, z))
        const lit = p.clone().sub(mid).normalize().multiplyScalar(0.75).addScaledVector(out, 0.45).add(new THREE.Vector3(0, 0.25, 0)).normalize()
        const face = out.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.2, r() - 0.5).multiplyScalar(0.8)).normalize()
        const u = new THREE.Vector3(0.01, 1, 0).cross(face).normalize().applyAxisAngle(face, r() * 6.28)
        const w = face.clone().cross(u)
        const size = leaf * (0.75 + r() * 0.55)
        c.copy(a).lerp(b, THREE.MathUtils.clamp(((p.y - low) / (high - low)) * 0.75 + (v * 0.5 + 0.5) * 0.3 + tone + (r() - 0.5) * 0.14, 0, 1))
        // A rounded leaf from two triangles.
        const q = [[-1, 0], [0, -0.7], [1, 0], [-1, 0], [1, 0], [0, 0.7]]
        for (const [cu, cw] of q) {
          pos.push(p.x + (u.x * cu + w.x * cw) * size, p.y + (u.y * cu + w.y * cw) * size, p.z + (u.z * cu + w.z * cw) * size)
          nor.push(lit.x, lit.y, lit.z)
          col.push(c.r, c.g, c.b)
        }
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    g.applyMatrix4(this.frame)
    this.parts.push(g)
    return this
  }

  bush(r: Rand, x: number, z: number, s: number, flowers = false) {
    const g = pick(r, LEAF)
    const high = new THREE.Color(g).offsetHSL(-0.02, 0.04, 0.1)
    this.blob(s * 0.82, x, s * 0.6, z, new THREE.Color(g).multiplyScalar(0.55), 0.85, g)
    this.leaves(r, 95, [x, s * 0.65, z], [s, s * 0.85, s], s * 0.2, new THREE.Color(g).multiplyScalar(0.7), high)
    if (flowers) this.leaves(r, 16, [x, s * 0.75, z], [s * 1.08, s * 0.9, s * 1.08], s * 0.17, pick(r, PETALS), pick(r, PETALS))
    return this
  }

  /** A few blades of grass, lit like the ground they stand on. */
  tuft(r: Rand, x: number, z: number, h: number, root?: Tint, tip?: Tint) {
    const blades = grassTuft(r, 4, h, root, tip)
    blades.applyMatrix4(new THREE.Matrix4().makeTranslation(x, 0, z).premultiply(this.frame))
    this.parts.push(blades)
    return this
  }

  /** A gable roof laid in courses of tiles, ridge along x, on a w by d wall top at y. */
  gable(w: number, rise: number, d: number, y: number, z: number, roof: string, wall: string, over = 0.035) {
    const h = d / 2
    const a = w / 2
    const tri = new THREE.BufferGeometry()
    tri.setAttribute('position', new THREE.Float32BufferAttribute([
      a, y, z + h, a, y, z - h, a, y + rise, z,
      -a, y, z - h, -a, y, z + h, -a, y + rise, z,
    ], 3))
    tri.computeVertexNormals()
    this.add(tri, wall)
    const r = rand(Math.round((w + d + rise) * 1000))
    const slope = Math.atan2(rise, h)
    const reach = (h + over) / Math.cos(slope)
    const span = w + over * 2
    const rows = Math.max(3, Math.round(reach / 0.06))
    const cols = Math.max(3, Math.round(span / 0.085))
    for (const side of [1, -1])
      for (let row = 0; row < rows; row++)
        for (let k = 0; k < cols; k++) {
          const along = ((row + 0.5) / rows) * reach
          const m = new THREE.Matrix4().makeRotationX(side * (slope - 0.07)).setPosition(
            -span / 2 + ((k + 0.5) / cols) * span,
            y + rise - along * Math.sin(slope) + 0.008,
            z + side * along * Math.cos(slope),
          )
          this.add(new THREE.BoxGeometry(span / cols, 0.02, reach / rows + 0.012), vary(r, roof, 0.07), m)
        }
    return this.box(span, 0.022, 0.035, 0, y + rise, z, new THREE.Color(roof).multiplyScalar(0.85))
  }

  /** Merges the parts into one geometry. */
  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts)
    this.parts.forEach((p) => p.dispose())
    this.parts = []
    if (!merged) throw new Error('empty model')
    return merged
  }
}

/** Curved blades, for grass and for crops. */
export function grassTuft(r: Rand, blades: number, h: number, root: Tint = '#728f3c', tipColor: Tint = '#9dba55') {
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const low = new THREE.Color(root)
  const high = new THREE.Color(tipColor)
  for (let i = 0; i < blades; i++) {
    const a = r() * Math.PI * 2
    const x = (r() - 0.5) * h * 0.9
    const z = (r() - 0.5) * h * 0.9
    const wide = h * 0.11
    const tall = h * (0.65 + r() * 0.5)
    const bend = h * (0.15 + r() * 0.35)
    const wx = Math.cos(a) * wide
    const wz = Math.sin(a) * wide
    const tip = [x - Math.sin(a) * bend, tall, z + Math.cos(a) * bend]
    // Both windings, so a blade shows from either side with the same light.
    for (const s of [1, -1]) {
      pos.push(x - wx * s, 0, z - wz * s, x + wx * s, 0, z + wz * s, tip[0], tip[1], tip[2])
      for (let k = 0; k < 3; k++) nor.push(0, 1, 0)
      col.push(low.r, low.g, low.b, low.r, low.g, low.b, high.r, high.g, high.b)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

export function wildflower() {
  const b = new Builder()
  b.box(0.003, 0.045, 0.003, 0, 0, 0, '#728f3c')
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2
    b.box(0.012, 0.004, 0.012, Math.cos(a) * 0.01, 0.045, Math.sin(a) * 0.01, '#ffffff')
  }
  return b.box(0.009, 0.006, 0.009, 0, 0.046, 0, '#ffd257').build()
}

export const GLASS: Tint[] = ['#5b7f90', '#6d93a0', '#527284', GLOW, GLOW]
export const TRIM = '#f3efe6'
export const LOT_TOP = 0.03

/** Windows on all four sides of a box centered on (0, z). */
export function windows(b: Builder, r: Rand, w: number, d: number, z: number, y0: number, floors: number, step: number, size: [number, number], gap: number, frame = true, skipFront = 0, panes = GLASS) {
  const [ww, wh] = size
  for (let f = 0; f < floors; f++) {
    const y = y0 + f * step
    for (const front of [true, false]) {
      const span = front ? w : d
      const n = Math.max(1, Math.floor((span - 0.06) / gap))
      for (let i = 0; i < n; i++) {
        const o = (i - (n - 1) / 2) * gap
        for (const side of [1, -1]) {
          if (front && side === 1 && f < skipFront) continue
          const glass = pick(r, panes)
          if (front) {
            if (frame) b.box(ww + 0.02, wh + 0.02, 0.008, o, y - 0.01, z + (side * d) / 2, TRIM)
            b.box(ww, wh, 0.016, o, y, z + (side * d) / 2, glass)
          } else {
            if (frame) b.box(0.008, wh + 0.02, ww + 0.02, (side * w) / 2, y - 0.01, z + o, TRIM)
            b.box(0.016, wh, ww, (side * w) / 2, y, z + o, glass)
          }
        }
      }
    }
  }
}

export function house(seed: number) {
  const r = rand(seed + 11)
  const b = new Builder()
  const wall = pick(r, ['#e9dfcb', '#d8c4a4', '#c9d3d6', '#f0ece2', '#b9c6b2', '#cf9f7c', '#a9b8c6'])
  const roof = pick(r, ['#b0593f', '#80675a', '#c0744c', '#6c7f88', '#96604a'])
  b.box(0.97, LOT_TOP, 0.97, 0, 0, 0, GRASS)
  const mirror = r() < 0.5 ? 1 : -1
  const floors = r() < 0.55 ? 2 : 1
  const w = 0.44 + r() * 0.08
  const d = 0.36 + r() * 0.06
  const h = 0.19 * floors + 0.03
  const x = -0.12 * mirror
  const z = -0.04
  const wingX = x + mirror * (w / 2 + 0.1)

  // Driveway and garage, then the path to the door.
  b.box(0.17, 0.006, 0.5, wingX, LOT_TOP, 0.24, '#a8a59d')
  b.box(0.21, 0.17, 0.3, wingX, LOT_TOP, z + 0.02, wall)
  b.box(0.15, 0.12, 0.012, wingX, LOT_TOP, z + 0.172, TRIM)
  b.at(wingX, 0, 0).gable(0.21, 0.07, 0.3, LOT_TOP + 0.17, z + 0.02, roof, wall, 0.02)
  b.at(0, 0, 0).box(0.06, 0.006, 0.36, x, LOT_TOP, 0.3, '#c2bdb0')

  b.box(w, h, d, x, LOT_TOP, z, wall)
  b.at(x, LOT_TOP, 0)
  windows(b, r, w, d, z, 0.075, floors, 0.19, [0.065, 0.085], 0.14)
  b.box(0.07, 0.14, 0.022, 0, 0, z + d / 2, pick(r, ['#8b3a2e', '#2f4f5f', '#5b4030', '#39573d']))
  if (r() < 0.6) {
    b.box(0.2, 0.014, 0.1, 0, 0.155, z + d / 2 + 0.045, roof)
    b.box(0.014, 0.155, 0.014, -0.085, 0, z + d / 2 + 0.085, TRIM)
    b.box(0.014, 0.155, 0.014, 0.085, 0, z + d / 2 + 0.085, TRIM)
  }
  const rise = 0.13 + r() * 0.06
  if (r() < 0.6) b.gable(w, rise, d, h, z, roof, wall)
  else b.at(x, LOT_TOP, z, Math.PI / 2).gable(d, rise, w, h, 0, roof, wall)
  b.at(x, LOT_TOP, 0).box(0.05, rise + 0.06, 0.05, w * 0.28, h, z - 0.06, '#8d5b4a')

  // Back garden: a fence, and sometimes a pool or a shed.
  b.at(0, LOT_TOP, 0)
  const fence = pick(r, ['#c9b592', '#efece4', '#8a6f52'])
  b.box(0.94, 0.06, 0.012, 0, 0, -0.47, fence)
  b.box(0.012, 0.06, 0.4, -0.47, 0, -0.27, fence)
  b.box(0.012, 0.06, 0.4, 0.47, 0, -0.27, fence)
  const extra = r()
  if (extra < 0.3) {
    b.box(0.3, 0.012, 0.15, x, 0, -0.36, '#e4dfd2')
    b.box(0.25, 0.015, 0.1, x, 0, -0.36, '#4fb3cf')
  } else if (extra < 0.6) b.box(0.13, 0.1, 0.1, 0.36 * mirror, 0, -0.38, '#8a6f52')
  for (const s of [-1, 1]) b.bush(r, x + s * 0.15, z + d / 2 + 0.07, 0.045 + r() * 0.012, r() < 0.7)
  b.bush(r, -0.38 * mirror, -0.38, 0.065, r() < 0.4)
  for (let i = 0; i < 60; i++) {
    const gx = (r() - 0.5) * 0.92
    const gz = (r() - 0.5) * 0.92
    if (Math.abs(gx - wingX) < 0.1 && gz > -0.1) continue
    if (Math.abs(gx - x) < 0.04 && gz > 0) continue
    if (extra < 0.3 && gz < -0.27) continue
    b.tuft(r, gx, gz, 0.03 + r() * 0.025)
  }
  const g = b.build()
  g.userData.smoke = new THREE.Vector3(x + w * 0.28, LOT_TOP + h + rise + 0.08, z - 0.06)
  return g
}

export function apartments(seed: number, tall = 0) {
  const r = rand(seed + 101)
  const b = new Builder()
  const wall = pick(r, ['#c98f6d', '#e3d8c4', '#a9644c', '#cfd4d6', '#d9b98c'])
  const accent = pick(r, ['#7c8c8f', '#7d4f3d', '#e9e4d8', '#6b7f86'])
  const floors = tall || 5 + Math.floor(r() * 3)
  const step = 0.185
  const w = 0.76
  const d = 0.56
  const z = -0.08
  const h = floors * step + 0.05
  b.box(0.97, LOT_TOP, 0.97, 0, 0, 0, '#cfc3ab')
  b.box(0.3, 0.012, 0.16, -0.3, LOT_TOP, 0.36, GRASS)
  b.box(0.3, 0.012, 0.16, 0.3, LOT_TOP, 0.36, GRASS)
  b.at(0, LOT_TOP, 0)
  b.box(w, h, d, 0, 0, z, wall)
  b.box(w + 0.02, step, d + 0.02, 0, 0, z, accent)
  windows(b, r, w, d, z, step + 0.055, floors - 1, step, [0.075, 0.1], 0.145)
  for (let i = -2; i <= 2; i++) if (i) b.box(0.11, 0.11, 0.02, i * 0.145, 0.03, z + d / 2 + 0.01, pick(r, GLASS))
  b.box(0.1, 0.14, 0.024, 0, 0, z + d / 2 + 0.01, '#5d6f72')
  b.box(0.2, 0.016, 0.12, 0, 0.155, z + d / 2 + 0.06, TRIM)
  for (let f = 1; f < floors; f++)
    for (const side of [-1, 1]) {
      const y = f * step + 0.03
      b.box(0.2, 0.012, 0.08, side * 0.22, y, z + d / 2 + 0.04, '#e6e2d8')
      b.box(0.2, 0.05, 0.008, side * 0.22, y + 0.012, z + d / 2 + 0.078, accent)
    }
  b.box(w + 0.03, 0.035, d + 0.03, 0, h, z, accent)
  b.box(w - 0.05, 0.012, d - 0.05, 0, h + 0.03, z, '#a89c89')
  b.box(0.16, 0.12, 0.14, -0.16, h + 0.03, z - 0.08, '#d5d1c7')
  b.box(0.1, 0.06, 0.1, 0.12, h + 0.04, z + 0.06, '#aab0b3')
  b.cyl(0.055, 0.055, 0.1, 0.24, h + 0.04, z - 0.12, '#7c5a43')
  b.at(0, LOT_TOP + 0.01, 0)
  for (const s of [-1, 1]) {
    b.bush(r, s * 0.38, 0.35, 0.05, true).bush(r, s * 0.23, 0.36, 0.042, r() < 0.5)
    for (let i = 0; i < 18; i++) b.tuft(r, s * 0.3 + (r() - 0.5) * 0.27, 0.36 + (r() - 0.5) * 0.13, 0.035)
  }
  return b.build()
}

export function shop(seed: number) {
  const r = rand(seed + 211)
  const b = new Builder()
  const wall = pick(r, ['#d6c3a3', '#b8694d', '#dfe2e1', '#8fa3ad', '#e5cf9d', '#a5806a'])
  const sign = pick(r, ['#c8402f', '#2769a8', '#2f8a5b', '#e0a02c', '#6b3f86'])
  const floors = 1 + Math.floor(r() * 3)
  const w = 0.88
  const d = 0.58
  const z = -0.14
  const step = 0.2
  const h = floors * step + 0.05
  b.box(0.97, LOT_TOP, 0.97, 0, 0, 0, '#aca291')
  for (let i = -2; i <= 2; i++) b.box(0.01, 0.003, 0.2, i * 0.18, LOT_TOP, 0.36, '#e8e6df')
  b.at(0, LOT_TOP, 0)
  b.box(w, h, d, 0, 0, z, wall)
  if (floors > 1) windows(b, r, w, d, z, step + 0.06, floors - 1, step, [0.09, 0.095], 0.15)
  const front = z + d / 2
  for (let i = -1; i <= 1; i++) b.box(0.22, 0.12, 0.016, i * 0.27, 0.015, front, i ? '#7fa3b8' : '#35505f')
  for (let i = 0; i < 8; i++) {
    const tilt = new THREE.Matrix4().makeRotationX(0.45).setPosition(-0.385 + i * 0.11, 0.155, front + 0.05)
    b.add(new THREE.BoxGeometry(0.11, 0.012, 0.12), i % 2 ? TRIM : sign, tilt)
  }
  b.box(0.42, 0.07, 0.025, 0, step - 0.01, front + 0.01, sign)
  b.box(0.3, 0.02, 0.03, 0, step + 0.015, front + 0.012, TRIM)
  b.box(w + 0.02, 0.04, d + 0.02, 0, h, z, TRIM)
  b.box(w - 0.05, 0.01, d - 0.05, 0, h + 0.034, z, '#9a8f80')
  b.box(0.14, 0.07, 0.11, -0.2, h + 0.04, z - 0.05, '#b8bcbd')
  b.box(0.1, 0.06, 0.1, 0.18, h + 0.04, z + 0.08, '#a5a9ab')
  return b.build()
}

/** Where smoke leaves each factory model, by variant. */
const CHIMNEY = new THREE.Vector3(-0.32, 0.86, -0.28)

export function factory(seed: number) {
  const r = rand(seed + 307)
  const b = new Builder()
  const wall = pick(r, ['#9c5a44', '#a7adb0', '#c0a878', '#7f919b'])
  const w = 0.62
  const d = 0.6
  const h = 0.32
  b.box(0.97, LOT_TOP, 0.97, 0, 0, 0, '#b8ab93')
  b.at(0, LOT_TOP, 0)
  b.box(w, h, d, 0.12, 0, -0.1, wall)
  if (seed % 2 === 0) {
    // Saw-tooth roof with skylights.
    for (let i = 0; i < 3; i++) {
      const x = 0.12 - w / 2 + (i + 0.5) * (w / 3)
      const m = new THREE.Matrix4().makeRotationZ(0.5).setPosition(x, h + 0.05, -0.1)
      b.add(new THREE.BoxGeometry(w / 3 + 0.02, 0.02, d + 0.02), '#7b7a74', m)
      b.box(0.014, 0.1, d - 0.04, x + w / 6 - 0.005, h, -0.1, '#8fb4c6')
    }
  } else {
    b.at(0.12, LOT_TOP, 0).gable(w, 0.11, d, h, -0.1, '#857f76', wall, 0.02)
    b.at(0, LOT_TOP, 0)
  }
  for (const x of [-0.06, 0.12, 0.3]) {
    b.box(0.13, 0.17, 0.014, x, 0, 0.2, '#d8d5cb')
    b.box(0.13, 0.012, 0.016, x, 0.085, 0.201, '#9d9a90')
  }
  b.box(w, 0.02, 0.014, 0.12, 0.23, 0.2, '#e0a02c')
  b.cyl(0.04, 0.055, 0.78, CHIMNEY.x, 0, CHIMNEY.z, '#b9785c', 12)
  b.cyl(0.042, 0.043, 0.05, CHIMNEY.x, 0.68, CHIMNEY.z, TRIM, 12)
  b.cyl(0.085, 0.085, 0.24, -0.33, 0, -0.03, '#d2d6d6', 14)
  b.cyl(0.02, 0.085, 0.04, -0.33, 0.24, -0.03, '#b9bdbd', 14)
  const crates = ['#c8562f', '#2f6f9c', '#d0a13a', '#4e8060']
  b.box(0.24, 0.09, 0.09, -0.3, 0, 0.32, pick(r, crates))
  b.box(0.24, 0.09, 0.09, -0.3, 0, 0.2, pick(r, crates))
  if (r() < 0.6) b.box(0.24, 0.09, 0.09, -0.3, 0.09, 0.26, pick(r, crates))
  const g = b.build()
  g.userData.smoke = CHIMNEY
  return g
}

export function emptyLot() {
  const r = rand(77)
  const b = new Builder()
  b.box(0.97, LOT_TOP - 0.006, 0.97, 0, 0, 0, GRASS)
  b.at(0, LOT_TOP - 0.006, 0)
  for (let i = 0; i < 110; i++) b.tuft(r, (r() - 0.5) * 0.92, (r() - 0.5) * 0.92, 0.04 + r() * 0.04)
  for (const x of [-0.36, 0.36]) for (const z of [-0.36, 0.36]) b.box(0.016, 0.09, 0.016, x, 0, z, '#d9b483')
  return b.build()
}

export function buildingSite() {
  const b = new Builder()
  b.box(0.97, LOT_TOP, 0.97, 0, 0, 0, '#a5814f')
  b.at(0, LOT_TOP, 0).box(0.66, 0.03, 0.5, 0, 0, -0.08, '#c3c0b8')
  for (const f of [0, 1]) {
    for (const x of [-0.29, 0, 0.29]) for (const z of [-0.29, 0.13]) b.box(0.025, 0.19, 0.025, x, 0.03 + f * 0.2, z, '#c65a35')
    b.box(0.64, 0.016, 0.48, 0, 0.21 + f * 0.2, -0.08, f ? '#c79a55' : '#c3c0b8')
  }
  for (const s of [-1, 1]) {
    b.box(0.95, 0.07, 0.01, 0, 0, s * 0.475, '#e0912c')
    b.box(0.01, 0.07, 0.95, s * 0.475, 0, 0, '#e0912c')
  }
  b.box(0.16, 0.05, 0.08, 0.3, 0, 0.32, '#c79a55')
  b.box(0.035, 1.35, 0.035, -0.4, 0, -0.38, '#e8b02e')
  return b.build()
}

/** The turning part of the crane; its mast stands at the origin. */
export function craneArm() {
  return new Builder()
    .box(0.95, 0.03, 0.03, 0.3, 0, 0, '#e8b02e')
    .box(0.1, 0.07, 0.06, -0.15, -0.05, 0, '#6b6b6b')
    .box(0.06, 0.07, 0.06, 0, 0.02, 0, '#f3efe6')
    .box(0.005, 0.5, 0.005, 0.6, -0.5, 0, '#333333')
    .box(0.1, 0.02, 0.05, 0.6, -0.52, 0, '#c65a35')
    .build()
}

/** Cars point along +x. White parts take the paint color. */
export function carModel() {
  const b = new Builder()
  b.box(0.26, 0.045, 0.115, 0, 0.022, 0, '#ffffff')
  b.box(0.14, 0.04, 0.1, -0.012, 0.067, 0, '#2a3640')
  b.box(0.11, 0.008, 0.098, -0.014, 0.105, 0, '#ffffff')
  wheels(b, 0.08, 0.055)
  b.box(0.006, 0.014, 0.09, 0.13, 0.044, 0, HEADLIGHT)
  b.box(0.006, 0.014, 0.09, -0.13, 0.044, 0, TAILLIGHT)
  return b.build()
}

export function busModel() {
  const b = new Builder()
  b.box(0.4, 0.13, 0.13, 0, 0.026, 0, '#ffffff').box(0.36, 0.01, 0.11, 0, 0.156, 0, '#f2f0ea')
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) b.box(0.056, 0.045, 0.004, -0.14 + i * 0.07, 0.09, s * 0.066, GLOW)
  b.box(0.004, 0.06, 0.11, 0.2, 0.08, 0, '#2a3640')
  b.box(0.006, 0.014, 0.1, 0.2, 0.044, 0, HEADLIGHT).box(0.006, 0.014, 0.1, -0.2, 0.044, 0, TAILLIGHT)
  wheels(b, 0.12, 0.06)
  return b.build()
}

export function truckModel() {
  const b = new Builder()
  b.box(0.27, 0.13, 0.13, -0.06, 0.045, 0, '#f2f0ea')
  b.box(0.1, 0.1, 0.12, 0.14, 0.03, 0, '#ffffff')
  b.box(0.012, 0.04, 0.1, 0.186, 0.082, 0, '#2a3640')
  b.box(0.36, 0.02, 0.1, 0, 0.026, 0, '#33363a')
  wheels(b, 0.12, 0.06)
  return b.build()
}

function wheels(b: Builder, x: number, z: number) {
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const m = new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(sx * x, 0.024, sz * z)
      b.add(new THREE.CylinderGeometry(0.024, 0.024, 0.02, 8), '#1d1f22', m)
    }
}

/** Someone out for a walk, facing +x. White parts take the coat color. */
export function personModel() {
  return new Builder()
    .box(0.014, 0.04, 0.024, 0, 0, 0, '#4a5560')
    .cyl(0.012, 0.02, 0.05, 0, 0.036, 0, '#ffffff', 8)
    .blob(0.014, 0, 0.1, 0, '#d9a886')
    .blob(0.0135, -0.003, 0.105, 0, '#5a4030', 0.8)
    .build()
}
