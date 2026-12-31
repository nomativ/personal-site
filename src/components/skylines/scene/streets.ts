// Roads, sidewalks, markings, street lamps and the traffic that drives on them.
import * as THREE from 'three'
import { Area, City, idx } from '../sim'
import { Builder, GLOW, GRASS, Rand, busModel, carModel, personModel, rand, truckModel } from './models'

/** Cells of scenery around the map. Starting roads run on across them and fade out. */
export const REACH = 15

/** Streets that exist only in the scenery, so the place seems to go on. None touches the map's edge. */
const OUTER: Record<Area, { x: number[]; y: number[] }> = {
  town: { x: [-4, -10, 19, 25], y: [-4, -9, 13, 18] },
  downtown: { x: [-2, -6, -10, -14, 16, 20, 24, 28], y: [-2, -6, -10, -14, 12, 16, 20, 24] },
  farmland: { x: [-7, 22], y: [-6, 17] },
}

export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const
const LANE = 0.15
const WALK = 0.17

export const worldX = (c: City, x: number) => x - (c.w - 1) / 2
export const worldZ = (c: City, y: number) => y - (c.h - 1) / 2

/** True for road cells, and for the starting roads continuing off the map. */
export function isRoad(c: City, x: number, y: number): boolean {
  const inX = x >= 0 && x < c.w
  const inY = y >= 0 && y < c.h
  if (inX && inY) return c.cells[idx(c, x, y)].road
  if (x < -REACH || y < -REACH || x >= c.w + REACH || y >= c.h + REACH) return false
  if (OUTER[c.area].x.includes(x) || OUTER[c.area].y.includes(y)) return true
  if (inX === inY) return false
  const edge = c.cells[idx(c, Math.min(c.w - 1, Math.max(0, x)), Math.min(c.h - 1, Math.max(0, y)))]
  return edge.road && edge.by === 'start'
}

const degree = (c: City, x: number, y: number) => DIRS.filter(([dx, dy]) => isRoad(c, x + dx, y + dy)).length
const isJunction = (c: City, x: number, y: number) => isRoad(c, x, y) && degree(c, x, y) >= 3

export function roadCells(c: City): [number, number][] {
  const out: [number, number][] = []
  for (let y = -REACH; y < c.h + REACH; y++)
    for (let x = -REACH; x < c.w + REACH; x++) if (isRoad(c, x, y)) out.push([x, y])
  return out
}

/** Which way the street lamp on a cell faces, or null where there is none. */
function lampAt(c: City, x: number, y: number): number | null {
  if ((x + y) % 2 !== 0 || isJunction(c, x, y)) return null
  const open = DIRS.map(([dx, dy]) => isRoad(c, x + dx, y + dy))
  if ((open[0] && open[2]) === (open[1] && open[3])) return null
  return (open[0] ? 0 : Math.PI / 2) + ((x + y) % 4 === 0 ? 0 : Math.PI)
}

/** A soft patch of light on the ground, brightest in the middle. For additive materials. */
function lightPatch(rx: number, rz: number, strength: number) {
  const g = new THREE.RingGeometry(0, 1, 20, 6).rotateX(-Math.PI / 2)
  const pos = g.getAttribute('position')
  const col = new Float32Array(pos.count * 3)
  const warm = new THREE.Color()
  // Falls off to black at the rim, which adds nothing.
  for (let i = 0; i < pos.count; i++) warm.set('#ffb765').multiplyScalar(strength * Math.max(0, 1 - Math.hypot(pos.getX(i), pos.getZ(i))) ** 2.2).toArray(col, i * 3)
  g.scale(rx, 1, rz)
  return g.setAttribute('color', new THREE.BufferAttribute(col, 3))
}

/** Where every street lamp hangs. */
export const lampSpots = (c: City) => roadCells(c).flatMap(([x, y]) => {
  const turn = lampAt(c, x, y)
  return turn === null ? [] : [{ x: worldX(c, x) + Math.sin(turn) * 0.21, z: worldZ(c, y) + Math.cos(turn) * 0.21 }]
})

/** 1 on the map, falling to 0 ten cells past it. */
const nearness = (c: City, x: number, y: number) => Math.max(0, 1 - Math.max(0, -x, -y, x - c.w + 1, y - c.h + 1) / 10)

export function streetGeometry(c: City): THREE.BufferGeometry {
  if (c.area === 'farmland') return laneGeometry(c)
  const b = new Builder()
  for (const [x, y] of roadCells(c)) {
    const X = worldX(c, x)
    const Z = worldZ(c, y)
    b.at(X, 0, Z).box(1, 0.012, 1, 0, 0, 0, '#77756f')
    const open = DIRS.map(([dx, dy]) => isRoad(c, x + dx, y + dy))
    DIRS.forEach(([dx, dy], k) => {
      if (!open[k]) {
        const across = 0.5 - WALK / 2
        b.box(dx ? WALK : 1, 0.034, dy ? WALK : 1, dx * across, 0, dy * across, '#d6cab2')
        return
      }
      const [ex, ey] = DIRS[(k + 1) % 4]
      if (open[(k + 1) % 4] && !isRoad(c, x + dx + ex, y + dy + ey))
        b.box(WALK, 0.034, WALK, (dx + ex) * (0.5 - WALK / 2), 0, (dy + ey) * (0.5 - WALK / 2), '#d6cab2')
    })
    if (isJunction(c, x, y)) {
      // Traffic lights on two corners, and a manhole.
      for (const s of [1, -1]) {
        if (isRoad(c, x + s, y + s)) continue
        b.at(X + s * 0.41, 0, Z + s * 0.41, s > 0 ? 0 : Math.PI).box(0.012, 0.3, 0.012, 0, 0, 0, '#5d625f').box(0.026, 0.07, 0.022, 0, 0.25, 0, '#3d4442')
        b.box(0.014, 0.014, 0.026, 0, 0.298, 0, '#d9604a').box(0.014, 0.014, 0.026, 0, 0.278, 0, '#e8b75a').box(0.014, 0.014, 0.026, 0, 0.258, 0, '#7fbf7f')
      }
      b.at(X, 0, Z).cyl(0.05, 0.05, 0.002, 0.12, 0.012, -0.1, '#65635d', 12)
      continue
    }
    DIRS.forEach(([dx, dy], k) => {
      if (!open[k]) return
      b.at(X, 0, Z, dx ? (dx > 0 ? 0 : Math.PI) : -dy * (Math.PI / 2)) // the road leaves along local +x
      if (!isJunction(c, x + dx, y + dy)) {
        b.box(0.2, 0.002, 0.014, 0.25, 0.012, 0, '#e9e4d0')
        return
      }
      for (let i = -3; i <= 3; i++) b.box(0.11, 0.002, 0.04, 0.42, 0.012, i * 0.085, '#e9e6dc')
      b.box(0.022, 0.002, 0.3, 0.31, 0.012, 0.16, '#e9e6dc')
    })
    const lamp = lampAt(c, x, y)
    if (lamp !== null) {
      b.at(X, 0, Z, lamp)
      b.box(0.014, 0.42, 0.014, 0, 0, 0.36, '#6f675c')
      b.box(0.012, 0.012, 0.16, 0, 0.42, 0.29, '#6f675c')
      b.box(0.03, 0.014, 0.05, 0, 0.41, 0.21, GLOW)
    }
  }
  return b.build()
}

/** Country lanes: packed earth with wheel ruts, grassy verges, and a fence beside the fields. */
function laneGeometry(c: City): THREE.BufferGeometry {
  const b = new Builder()
  const r = rand(23)
  for (const [x, y] of roadCells(c)) {
    const X = worldX(c, x)
    const Z = worldZ(c, y)
    b.at(X, 0, Z).box(1, 0.01, 1, 0, 0, 0, '#bda47a')
    const open = DIRS.map(([dx, dy]) => isRoad(c, x + dx, y + dy))
    DIRS.forEach(([dx, dy], k) => {
      if (open[k]) {
        b.at(X, 0, Z, dx ? (dx > 0 ? 0 : Math.PI) : -dy * (Math.PI / 2))
        for (const s of [-1, 1]) b.box(0.5, 0.002, 0.05, 0.25, 0.01, s * 0.11, '#a48b62')
        return
      }
      b.at(X, 0, Z, Math.atan2(dx, dy)).box(1, 0.018, 0.22, 0, 0, 0.39, GRASS)
      for (let i = 0; i < 9; i++) b.tuft(r, r() - 0.5, 0.3 + r() * 0.18, 0.05)
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= c.w || ny >= c.h || c.cells[idx(c, nx, ny)].zone !== 'ind') return
      for (const p of [-0.375, -0.125, 0.125, 0.375]) b.box(0.016, 0.085, 0.016, p, 0.01, 0.47, '#b0916a')
      for (const h of [0.035, 0.068]) b.box(1, 0.01, 0.008, 0, h, 0.47, '#c2a47c')
    })
  }
  return b.build()
}

/** Straight stretches of street, up to `out` cells past the map, for things that stand or walk beside them. */
function curbs(c: City, out: number) {
  return roadCells(c).flatMap(([x, y]) => {
    if (x < -out || y < -out || x >= c.w + out || y >= c.h + out || isJunction(c, x, y)) return []
    return DIRS.flatMap(([dx, dy]) => (isRoad(c, x + dx, y + dy) ? [] : [{ x, y, dx, dy }]))
  })
}

/** Cars left at the curb. */
export function parkedCars(c: City, material: THREE.Material): THREE.InstancedMesh {
  const r = rand(61)
  const share = { town: 0.22, downtown: 0.42, farmland: 0 }[c.area]
  const spots = curbs(c, 7).filter(() => r() < share)
  const mesh = new THREE.InstancedMesh(carModel(), material, spots.length)
  const m = new THREE.Matrix4()
  const color = new THREE.Color()
  spots.forEach(({ x, y, dx, dy }, i) => {
    const along = (r() - 0.5) * 0.4
    m.makeRotationY(Math.atan2(dx, dy)).setPosition(worldX(c, x) + dx * 0.268 + dy * along, 0.012, worldZ(c, y) + dy * 0.268 + dx * along)
    mesh.setMatrixAt(i, m)
    mesh.setColorAt(i, color.set(PAINT[Math.floor(r() * PAINT.length)]))
  })
  mesh.castShadow = true
  return mesh
}

const COATS = ['#d0705a', '#6f9fb0', '#e8b75a', '#8fae7c', '#c9a0a6', '#f1e6d2', '#7a6f9b', '#4f6f7f']

/** People strolling up and down the sidewalks. */
export class Walkers {
  readonly mesh: THREE.InstancedMesh
  private people: { x: number; z: number; ax: number; az: number; half: number; at: number; pace: number }[] = []
  private m = new THREE.Matrix4()

  constructor(c: City, material: THREE.Material, small: boolean) {
    const r = rand(83)
    const count = Math.round({ town: 30, downtown: 90, farmland: 0 }[c.area] * (small ? 0.5 : 1))
    const all = curbs(c, 2)
    if (all.length)
      for (let i = 0; i < count; i++) {
        const { x, y, dx, dy } = all[Math.floor(r() * all.length)]
        // As far as this side of the street runs in each direction.
        const run = (s: number) => {
          let n = 0
          while (all.some((k) => k.x === x + dy * s * (n + 1) && k.y === y + dx * s * (n + 1) && k.dx === dx && k.dy === dy)) n++
          return n
        }
        const back = run(-1)
        const on = run(1)
        const half = (back + on + 1) / 2 - 0.08
        const mid = (on - back) / 2
        const side = 0.4 + r() * 0.07
        this.people.push({
          x: worldX(c, x) + dx * side + dy * mid, z: worldZ(c, y) + dy * side + dx * mid, ax: dy, az: dx,
          half, at: r() * half * 4, pace: 0.07 + r() * 0.06,
        })
      }
    this.mesh = new THREE.InstancedMesh(personModel(), material, this.people.length)
    this.mesh.castShadow = true
    this.mesh.frustumCulled = false
    const color = new THREE.Color()
    this.people.forEach((_, i) => this.mesh.setColorAt(i, color.set(COATS[Math.floor(r() * COATS.length)])))
    this.update(0, 0)
  }

  update(dt: number, now: number) {
    this.people.forEach((p, i) => {
      p.at = (p.at + p.pace * dt) % (p.half * 4)
      const out = p.at < p.half * 2
      const t = out ? p.at - p.half : p.half * 3 - p.at
      const s = out ? 1 : -1
      this.m.makeRotationY(Math.atan2(-p.az * s, p.ax * s)).setPosition(p.x + p.ax * t, 0.034 + Math.abs(Math.sin(now * 6 + i)) * 0.003, p.z + p.az * t)
      this.mesh.setMatrixAt(i, this.m)
    })
    this.mesh.instanceMatrix.needsUpdate = true
  }
}

interface Car { x: number; y: number; from: number; to: number; t: number; speed: number; top: number; px: number; pz: number; hx: number; hz: number }

const PAINT = ['#fbf3e3', '#e7d6b8', '#d0705a', '#6f9fb0', '#e8b75a', '#8fae7c', '#c9a0a6', '#8a9aa6']

export class Traffic {
  readonly meshes: THREE.InstancedMesh[]
  private beams: THREE.InstancedMesh
  private cars: Car[] = []
  private r: Rand = rand(42)
  private trucks: number
  private m = new THREE.Matrix4()
  private size = new THREE.Vector3()

  constructor(private city: City, material: THREE.Material, light: THREE.Material, count: number) {
    this.trucks = Math.round(count * (city.area === 'farmland' ? 0.5 : 0.18))
    this.meshes = [
      new THREE.InstancedMesh(carModel(), material, count - this.trucks),
      new THREE.InstancedMesh(city.area === 'downtown' ? busModel() : truckModel(), material, this.trucks),
    ]
    for (let i = 0; i < count; i++) {
      const car: Car = { x: 0, y: 0, from: 0, to: 0, t: 0, speed: 0, top: 0.75 + this.r() * 0.35, px: 0, pz: 0, hx: 1, hz: 0 }
      this.spawn(car)
      this.cars.push(car)
    }
    const paint = new THREE.Color()
    this.beams = new THREE.InstancedMesh(lightPatch(0.34, 0.16, 1).translate(0.4, 0.03, 0), light, count)
    this.beams.frustumCulled = false
    for (const mesh of this.meshes) {
      mesh.castShadow = true
      mesh.frustumCulled = false
      for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, paint.set(PAINT[Math.floor(this.r() * PAINT.length)]))
    }
    if (city.area === 'downtown') for (let i = 0; i < this.trucks; i++) this.meshes[1].setColorAt(i, paint.set(i % 3 ? '#e8a33d' : '#4f8f86'))
    this.cars.forEach((c) => this.place(c))
    this.meshes.push(this.beams)
  }

  setCity(city: City) {
    if (city === this.city) return
    this.city = city
    // Cars on a road that has gone start again on one that's there.
    for (const car of this.cars) {
      const [dx, dy] = DIRS[car.to]
      const leaving = this.offMap(car.x, car.y)
      if (!isRoad(city, car.x, car.y) || (!leaving && !isRoad(city, car.x + dx, car.y + dy))) this.spawn(car)
    }
  }

  private spawn(car: Car) {
    const cells = roadCells(this.city).filter(([x, y]) => !isJunction(this.city, x, y))
    if (!cells.length) return
    const [x, y] = cells[Math.floor(this.r() * cells.length)]
    const ways = [0, 1, 2, 3].filter((k) => isRoad(this.city, x + DIRS[k][0], y + DIRS[k][1]))
    const to = ways[Math.floor(this.r() * ways.length)] ?? 0
    Object.assign(car, { x, y, from: to, to, t: this.r() * 0.6, speed: 0 })
  }

  update(dt: number, now: number) {
    for (const car of this.cars) {
      let want = car.top
      const [dx, dy] = DIRS[car.to]
      if (car.t > 0.5 && car.t < 0.72 && isJunction(this.city, car.x + dx, car.y + dy) && !this.green(car.x + dx, car.y + dy, dx !== 0, now))
        want = car.t > 0.62 ? 0 : car.top * 0.35
      for (const o of this.cars) {
        if (o === car) continue
        const ox = o.px - car.px
        const oz = o.pz - car.pz
        const ahead = ox * car.hx + oz * car.hz
        if (ahead <= 0 || ahead > 0.62 || Math.abs(ox * car.hz - oz * car.hx) > 0.1) continue
        if (o.hx * car.hx + o.hz * car.hz > 0.3) want = Math.min(want, ahead < 0.42 ? 0 : o.speed)
      }
      car.speed += Math.max(-3 * dt, Math.min(0.9 * dt, want - car.speed))
      car.t += Math.max(0, car.speed) * dt
      if (car.t >= 1) this.advance(car)
      this.place(car)
    }
    const cars = this.meshes[0].count
    this.cars.forEach((car, i) => {
      const s = this.shown(car)
      this.m.makeRotationY(Math.atan2(-car.hz, car.hx)).scale(this.size.setScalar(s)).setPosition(car.px, 0.012, car.pz)
      if (i < cars) this.meshes[0].setMatrixAt(i, this.m)
      else this.meshes[1].setMatrixAt(i - cars, this.m)
      this.beams.setMatrixAt(i, this.m.scale(this.size.setScalar(Math.max(0.001, nearness(this.city, car.x, car.y)))))
    })
    this.meshes.forEach((mesh) => (mesh.instanceMatrix.needsUpdate = true))
  }

  /** Lights change every 5 seconds, with a second where everyone waits. */
  private green(x: number, y: number, alongX: boolean, now: number) {
    const p = now + (x * 7 + y * 3) % 10
    return p % 5 < 4 && (Math.floor(p / 5) % 2 === 0) === alongX
  }

  private advance(car: Car) {
    car.t -= 1
    car.x += DIRS[car.to][0]
    car.y += DIRS[car.to][1]
    car.from = car.to
    const back = (car.from + 2) % 4
    // Roads end at the edge of the land: drive off there, and come back in on another road.
    if (this.offMap(car.x, car.y) && !isRoad(this.city, car.x + DIRS[car.from][0], car.y + DIRS[car.from][1])) {
      car.to = car.from
      return
    }
    if (!isRoad(this.city, car.x, car.y)) return this.enter(car)
    const ways = [0, 1, 2, 3].filter((k) => k !== back && isRoad(this.city, car.x + DIRS[k][0], car.y + DIRS[k][1]))
    // Most cars go straight on; at a dead end they turn back.
    if (ways.includes(car.from) && this.r() < 0.6) car.to = car.from
    else car.to = ways.length ? ways[Math.floor(this.r() * ways.length)] : back
  }

  private offMap(x: number, y: number) {
    return x < 0 || y < 0 || x >= this.city.w || y >= this.city.h
  }

  /** Starts a car at the land's edge, heading in. */
  private enter(car: Car) {
    const gates = roadCells(this.city).flatMap(([x, y]) =>
      this.offMap(x, y) ? [0, 1, 2, 3].flatMap((k) => (!isRoad(this.city, x - DIRS[k][0], y - DIRS[k][1]) && isRoad(this.city, x + DIRS[k][0], y + DIRS[k][1]) ? [{ x, y, k }] : [])) : [])
    if (!gates.length) return this.spawn(car)
    const { x, y, k } = gates[Math.floor(this.r() * gates.length)]
    Object.assign(car, { x, y, from: k, to: k, t: 0 })
  }

  /** Cars shrink away as they leave and grow as they arrive. */
  private shown(car: Car) {
    if (!this.offMap(car.x, car.y)) return 1
    const [dx, dy] = DIRS[car.to]
    const leaving = !isRoad(this.city, car.x + dx, car.y + dy)
    const arriving = !isRoad(this.city, car.x - DIRS[car.from][0], car.y - DIRS[car.from][1])
    return Math.max(0.001, leaving ? Math.min(1, (1 - car.t) * 2.5) : arriving ? Math.min(1, car.t * 2.5) : 1)
  }

  private place(car: Car) {
    const cx = worldX(this.city, car.x)
    const cz = worldZ(this.city, car.y)
    const [ax, az] = DIRS[car.from]
    const [bx, bz] = DIRS[car.to]
    const x0 = cx - ax * 0.5 - az * LANE
    const z0 = cz - az * 0.5 + ax * LANE
    const x2 = cx + bx * 0.5 - bz * LANE
    const z2 = cz + bz * 0.5 + bx * LANE
    const x1 = car.from === car.to ? (x0 + x2) / 2 : cx - (az + bz) * LANE
    const z1 = car.from === car.to ? (z0 + z2) / 2 : cz + (ax + bx) * LANE
    const t = car.t
    const u = 1 - t
    car.px = u * u * x0 + 2 * u * t * x1 + t * t * x2
    car.pz = u * u * z0 + 2 * u * t * z1 + t * t * z2
    const hx = u * (x1 - x0) + t * (x2 - x1)
    const hz = u * (z1 - z0) + t * (z2 - z1)
    const n = Math.hypot(hx, hz)
    if (n > 1e-4) {
      car.hx = hx / n
      car.hz = hz / n
    }
  }
}
