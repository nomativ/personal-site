// Roads, sidewalks, markings, street lamps and the traffic that drives on them.
import * as THREE from 'three'
import { City, idx } from '../sim'
import { Builder, GLOW, Rand, carModel, rand, truckModel } from './models'

/** How far the starting roads run on past the edge of the map. */
export const REACH = 16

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
  if (inX === inY) return false
  if (x < -REACH || y < -REACH || x >= c.w + REACH || y >= c.h + REACH) return false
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

export function streetGeometry(c: City): THREE.BufferGeometry {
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
    if (isJunction(c, x, y)) continue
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
    const straight = (open[0] && open[2]) !== (open[1] && open[3])
    if (straight && (x + y) % 2 === 0) {
      const alongX = open[0]
      const side = (x + y) % 4 === 0 ? 1 : -1
      b.at(X, 0, Z, (alongX ? 0 : Math.PI / 2) + (side > 0 ? 0 : Math.PI))
      b.box(0.014, 0.42, 0.014, 0, 0, 0.36, '#6f675c')
      b.box(0.012, 0.012, 0.16, 0, 0.42, 0.29, '#6f675c')
      b.box(0.03, 0.014, 0.05, 0, 0.41, 0.21, GLOW)
    }
  }
  return b.build()
}

interface Car { x: number; y: number; from: number; to: number; t: number; speed: number; top: number; px: number; pz: number; hx: number; hz: number }

const PAINT = ['#fbf3e3', '#e7d6b8', '#d0705a', '#6f9fb0', '#e8b75a', '#8fae7c', '#c9a0a6', '#8a9aa6']

export class Traffic {
  readonly meshes: THREE.InstancedMesh[]
  private cars: Car[] = []
  private r: Rand = rand(42)
  private trucks: number
  private m = new THREE.Matrix4()

  constructor(private city: City, material: THREE.Material, count: number) {
    this.trucks = Math.round(count * 0.18)
    this.meshes = [
      new THREE.InstancedMesh(carModel(), material, count - this.trucks),
      new THREE.InstancedMesh(truckModel(), material, this.trucks),
    ]
    for (let i = 0; i < count; i++) {
      const car: Car = { x: 0, y: 0, from: 0, to: 0, t: 0, speed: 0, top: 0.75 + this.r() * 0.35, px: 0, pz: 0, hx: 1, hz: 0 }
      this.spawn(car)
      this.cars.push(car)
    }
    const paint = new THREE.Color()
    for (const mesh of this.meshes) {
      mesh.castShadow = true
      mesh.frustumCulled = false
      for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, paint.set(PAINT[Math.floor(this.r() * PAINT.length)]))
    }
    this.cars.forEach((c) => this.place(c))
  }

  setCity(city: City) {
    if (city === this.city) return
    this.city = city
    // Cars on a road that has gone start again on one that's there.
    for (const car of this.cars) {
      const [dx, dy] = DIRS[car.to]
      if (!isRoad(city, car.x, car.y) || !isRoad(city, car.x + dx, car.y + dy)) this.spawn(car)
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
      this.m.makeRotationY(Math.atan2(-car.hz, car.hx)).setPosition(car.px, 0.012, car.pz)
      if (i < cars) this.meshes[0].setMatrixAt(i, this.m)
      else this.meshes[1].setMatrixAt(i - cars, this.m)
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
    const ways = [0, 1, 2, 3].filter((k) => k !== back && isRoad(this.city, car.x + DIRS[k][0], car.y + DIRS[k][1]))
    // Most cars go straight on; at the end of a road they turn back, out in the haze.
    if (ways.includes(car.from) && this.r() < 0.6) car.to = car.from
    else car.to = ways.length ? ways[Math.floor(this.r() * ways.length)] : back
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
