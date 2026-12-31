// The elevated railway over Downtown's streets: track, stations and trains. Scenery only.
import * as THREE from 'three'
import { City, idx } from '../sim'
import { Builder, GLOW, TRIM } from './models'
import { REACH, isRoad, worldX, worldZ } from './streets'

interface Line { alongX: boolean; at: number; height: number; stops: number[] }

/** The lines cross at a corner of the park, one above the other. `stops` are cells along the line. */
const LINES: Line[] = [
  { alongX: false, at: 7, height: 0.6, stops: [-7, 5, 17] },
  { alongX: true, at: 3, height: 0.98, stops: [-6, 9, 21] },
]
const TRACK = 0.1 // each track's distance from the middle of the deck
const CAR = 0.6
const CARS = 4
const TOP = 1.5
const PULL = 0.45 // speeding up and slowing down
const WAIT = 4 // seconds at a station

interface Train { line: Line; way: 1 | -1; at: number; speed: number; wait: number }

export class Railway {
  readonly meshes: THREE.Mesh[] = []
  private cars: THREE.InstancedMesh | null = null
  private trains: Train[] = []
  private m = new THREE.Matrix4()

  constructor(private city: City, material: THREE.Material) {
    if (city.area !== 'downtown') return
    // A line needs its street: it is gone if the street under it is.
    const lines = LINES.filter((l) => city.cells.every((_, i) => {
      const [x, y] = [i % city.w, Math.floor(i / city.w)]
      return (l.alongX ? y : x) !== l.at || city.cells[idx(city, x, y)].road
    }))
    if (!lines.length) return
    const track = new THREE.Mesh(trackGeometry(city, lines), material)
    track.castShadow = track.receiveShadow = true
    for (const line of lines)
      for (const way of [1, -1] as const)
        for (const k of [0.05, 0.38, 0.71]) this.trains.push({ line, way, at: this.length(line) * (way > 0 ? k : k + 0.16), speed: TOP, wait: 0 })
    this.cars = new THREE.InstancedMesh(trainCar(), material, this.trains.length * CARS)
    this.cars.castShadow = true
    this.cars.frustumCulled = false
    this.meshes.push(track, this.cars)
    this.update(0)
  }

  private length(line: Line) {
    return (line.alongX ? this.city.w : this.city.h) + REACH * 2
  }

  update(dt: number) {
    if (!this.cars) return
    this.trains.forEach((t, k) => {
      const length = this.length(t.line)
      this.move(t, length, dt)
      for (let i = 0; i < CARS; i++) {
        const s = (t.at + (i - (CARS - 1) / 2) * CAR - length / 2) * t.way
        const side = t.way * TRACK
        const street = t.line.alongX ? worldZ(this.city, t.line.at) : worldX(this.city, t.line.at)
        if (t.line.alongX) this.m.identity().setPosition(s, t.line.height, street + side)
        else this.m.makeRotationY(-Math.PI / 2).setPosition(street - side, t.line.height, s)
        this.cars!.setMatrixAt(k * CARS + i, this.m)
      }
    })
    this.cars.instanceMatrix.needsUpdate = true
  }

  /** `at` runs from 0 to the line's length in the train's own direction. Both ends are lost in the haze. */
  private move(t: Train, length: number, dt: number) {
    if (t.wait > 0) {
      t.wait -= dt
      return
    }
    const stops = t.line.stops.map((c) => (t.way > 0 ? c + REACH + 0.5 : length - c - REACH - 0.5))
    const left = Math.min(...stops.map((s) => s - t.at).filter((d) => d > 1e-3))
    t.speed = Math.min(TOP, t.speed + PULL * dt, Math.sqrt(2 * PULL * left) + 0.02)
    if (t.speed * dt >= left) {
      t.at += left
      t.speed = 0
      t.wait = WAIT
      return
    }
    t.at += t.speed * dt
    if (t.at > length + CAR * 2) t.at = -CAR * 2
  }
}

function trackGeometry(c: City, lines: Line[]) {
  const b = new Builder()
  const steel = '#7f9a94'
  for (const { alongX, at, height, stops } of lines) {
    const place = (cell: number) => (alongX ? b.at(worldX(c, cell), 0, worldZ(c, at)) : b.at(worldX(c, at), 0, worldZ(c, cell), -Math.PI / 2))
    for (let cell = -REACH; cell < (alongX ? c.w : c.h) + REACH; cell++) {
      place(cell).box(1, 0.03, 0.4, 0, height - 0.04, 0, '#8d8577')
      for (const s of [-1, 1]) {
        b.box(1, 0.075, 0.018, 0, height - 0.055, s * 0.2, steel)
        for (const rail of [-0.035, 0.035]) b.box(1, 0.008, 0.006, 0, height - 0.01, s * TRACK + rail, '#c9c4b8')
      }
      for (let i = 0; i < 6; i++) b.box(0.03, 0.004, 0.34, -0.42 + i * 0.167, height - 0.01, 0, '#6b5f52')
      // Legs stand at the curbs, clear of the crossings.
      const junction = alongX ? isRoad(c, cell, at - 1) || isRoad(c, cell, at + 1) : isRoad(c, at - 1, cell) || isRoad(c, at + 1, cell)
      if (junction) continue
      for (const s of [-1, 1]) b.box(0.04, height - 0.09, 0.04, 0, 0, s * 0.36, steel)
      b.box(0.05, 0.05, 0.78, 0, height - 0.1, 0, steel)
    }
    for (const stop of stops) {
      place(stop)
      for (const s of [-1, 1]) {
        b.box(2.5, 0.05, 0.2, 0, height - 0.02, s * 0.33, '#d6cab2').box(2.5, 0.004, 0.02, 0, height + 0.03, s * 0.245, '#e8b75a')
        b.box(2.5, 0.09, 0.012, 0, height + 0.03, s * 0.425, '#4f7f78')
        for (const x of [-0.75, -0.25, 0.25, 0.75]) b.box(0.016, 0.26, 0.016, x, height + 0.03, s * 0.39, steel)
        b.box(1.7, 0.02, 0.15, 0, height + 0.28, s * 0.385, '#6f978d').box(1.6, 0.01, 0.03, 0, height + 0.27, s * 0.35, GLOW)
        b.box(0.34, 0.06, 0.012, 0, height + 0.19, s * 0.39, TRIM)
        // Stairs down to the sidewalk.
        const steps = 8
        for (let i = 0; i < steps; i++) b.box(0.075, 0.02, 0.1, s * (1.28 + i * 0.07), (height + 0.01) * (1 - (i + 1) / (steps + 1)), s * 0.4, '#b9ae9a')
      }
    }
  }
  return b.build()
}

/** One rounded silver car with a colored band. Runs along x. */
function trainCar() {
  const b = new Builder()
  const long = CAR - 0.03
  b.box(long, 0.115, 0.13, 0, 0.018, 0, '#e4e2da').box(long - 0.03, 0.014, 0.1, 0, 0.133, 0, '#c3c2bb')
  b.box(long + 0.002, 0.018, 0.132, 0, 0.034, 0, '#c8604a').box(long - 0.06, 0.02, 0.09, 0, 0, 0, '#3d4442')
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) b.box(0.062, 0.042, 0.004, -0.22 + i * 0.088, 0.072, s * 0.066, GLOW)
    b.box(0.004, 0.045, 0.09, s * long / 2, 0.07, 0, '#4b626c')
  }
  b.box(0.14, 0.02, 0.06, 0, 0.147, 0, '#a9a8a2')
  return b.build()
}
