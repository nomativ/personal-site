// Draws the sim's city in 3D and shows what the agent is doing in it.
// It only reads the city and the open plan; the sim and the chat stay in charge.
import * as THREE from 'three'
import { City, Plan, Zone, touchesRoad, xy } from '../sim'
import {
  ModelLibrary, buildingSite, craneArm, emptyLot, grassTuft, leafyTree, poplarTree, rand, wildflower,
} from './models'
import { Lens, windy } from './look'
import { DIRS, REACH, Traffic, isRoad, streetGeometry, worldX, worldZ } from './streets'

export interface SceneState {
  city: City
  plan: Plan | null
  leftOut: number[]
  remove: number[]
  /** Set while the agent looks around: which neighborhood, or -1 for the whole city. */
  scan: number | null
}

interface Lot { key: string; zone: Zone | null; mesh: THREE.Mesh | null; part: THREE.Mesh | null; turn: number }
interface Anim { mesh: THREE.Mesh; start: number; length: number; kind: 'rise' | 'fall'; done?: () => void }
interface Puff { p: THREE.Vector3; v: THREE.Vector3; age: number; life: number; size: number }

interface Spot { x: number; z: number; s: number; color: THREE.Color }

const HAZE = '#e3e2c8'
const PUFFS = 140
const OPENING = 9 // seconds the camera takes to come down into town
const DWELL = 6.5 // seconds the camera stays with each place

/** Meadow color: slow drifts from deep green to sunlit yellow-green. */
function grassColor(x: number, z: number): THREE.Color {
  const n = Math.sin(x * 0.55 + 1) * Math.cos(z * 0.48) * 0.5 + Math.sin(x * 1.3 + z * 1.1) * 0.25
  return new THREE.Color().setHSL(0.222 - n * 0.022, 0.47 + n * 0.04, 0.42 + n * 0.04)
}

export class CityScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(34, 1, 0.5, 90)
  private models = new ModelLibrary()
  private paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 })
  private doomed = new THREE.MeshStandardMaterial({ vertexColors: true, color: '#ff9a88', emissive: '#c8382a', emissiveIntensity: 0.5, roughness: 0.9 })
  private ghost = new THREE.MeshStandardMaterial({ color: '#6fb4e8', emissive: '#3b8fd9', emissiveIntensity: 0.45, transparent: true, opacity: 0.55 })
  private wind = { value: 0 }
  private flora = windy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), this.wind)
  private lens: Lens
  private motes: THREE.Points
  private smokeMat = new THREE.MeshLambertMaterial({ color: '#fff6e6', transparent: true, opacity: 0.5 })
  private markerMat = new THREE.MeshBasicMaterial({ color: '#ffb04a', transparent: true, opacity: 0.9, depthWrite: false })
  private lots: Lot[] = []
  private ghosts = new THREE.Group()
  private marker = new THREE.Group()
  private pulse: THREE.Mesh
  private streets: THREE.Mesh | null = null
  private plants: THREE.InstancedMesh[] = []
  private traffic: Traffic | null = null
  private puffs: Puff[] = []
  private puffMesh: THREE.InstancedMesh
  private anims: Anim[] = []
  private recent = new Map<number, number>() // cells the agent changed, and until when they matter
  private state: SceneState | null = null
  private roadKey = ''
  private meadowKey = ''
  private now = 0
  private last = 0
  private smokeAt = 0
  private focusKey = ''
  private focusStart = 0
  private look = new THREE.Vector3(0, 0, 0)
  private glide = new THREE.Vector3() // how fast the camera's focus is moving
  private dist = 13
  private inset = 0
  private insetBottom = 0
  private running = false
  private small: boolean
  private still: boolean

  constructor(private host: HTMLElement) {
    this.small = window.matchMedia('(max-width: 767px)').matches
    this.still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.small ? 1.5 : 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.02
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%'
    host.appendChild(this.renderer.domElement)

    this.scene.background = new THREE.Color(HAZE)
    this.scene.fog = new THREE.Fog(HAZE, 13, 38)
    this.scene.add(new THREE.HemisphereLight('#c9d8f0', '#a39a5c', 1.55))
    const sun = new THREE.DirectionalLight('#ffd08a', 4)
    sun.position.set(-17, 13, 8)
    sun.castShadow = true
    sun.shadow.mapSize.setScalar(this.small ? 2048 : 4096)
    Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 14, bottom: -14, near: 1, far: 50 })
    sun.shadow.normalBias = 0.015
    sun.shadow.radius = 3
    this.scene.add(sun)

    const flat = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const mesh = new THREE.Mesh(g, m)
      mesh.rotation.x = -Math.PI / 2
      mesh.position.y = 0.05
      mesh.renderOrder = 2
      return mesh
    }
    this.pulse = flat(new THREE.RingGeometry(0.97, 1, 64), this.markerMat.clone())
    this.marker.add(flat(new THREE.RingGeometry(0.93, 0.97, 64), this.markerMat), this.pulse)
    this.marker.visible = false
    this.puffMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), this.smokeMat, PUFFS)
    this.puffMesh.count = 0
    this.puffMesh.frustumCulled = false
    this.motes = this.makeMotes()
    this.lens = new Lens(this.renderer)
    this.scene.add(this.ghosts, this.marker, this.puffMesh, this.motes)
  }

  /** Pixels covered by the chat on the right and at the bottom, so the action stays in the clear part. */
  resize(inset: number, insetBottom = 0) {
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    if (!w || !h) return
    this.inset = inset
    this.insetBottom = insetBottom
    // Full-screen on a big display needs no more than about 5 million pixels.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.small ? 1.5 : 2, Math.max(1, Math.sqrt(5e6 / (w * h)))))
    this.renderer.setSize(w, h, false)
    this.lens.resize(w, h)
    this.camera.aspect = w / h
    this.camera.setViewOffset(w, h, inset / 2, insetBottom / 2, w, h)
    this.camera.updateProjectionMatrix()
    if (!this.running) this.draw(0)
  }

  setState(next: SceneState) {
    const first = !this.state
    const before = this.state
    this.state = next
    const { city } = next
    const roadKey = city.cells.map((c) => (c.road ? 1 : 0)).join('')
    if (roadKey !== this.roadKey) {
      this.roadKey = roadKey
      this.layStreets(city)
    }
    // Plants grow wherever there is no road and no lot, so clear and replant when that changes.
    const meadowKey = city.cells.map((c) => (c.road ? 2 : c.zone ? 1 : 0)).join('')
    if (meadowKey !== this.meadowKey) {
      this.meadowKey = meadowKey
      this.plant(city)
    }
    if (first) {
      this.scene.add(this.terrain(city))
      this.traffic = new Traffic(city, this.paint, this.small ? 32 : 54)
      this.scene.add(...this.traffic.meshes)
    }
    this.traffic?.setCity(city)
    // A new city object from Start over must not look like the agent's work.
    const restarted = before !== null && city.week < before.city.week
    if (restarted) this.recent.clear()
    city.cells.forEach((_, i) => this.syncLot(i, first || restarted))
    this.syncPlan()
    if (!this.running) this.draw(0)
  }

  setRunning(on: boolean) {
    if (on === this.running) return
    this.running = on
    this.last = 0
    this.renderer.setAnimationLoop(on ? (t) => this.frame(t) : null)
  }

  dispose() {
    this.setRunning(false)
    this.models.dispose()
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose()
      if (o instanceof THREE.InstancedMesh) o.dispose()
      if (o instanceof THREE.DirectionalLight) o.dispose()
    })
    for (const m of [this.paint, this.flora, this.motes.material as THREE.Material, this.doomed, this.ghost, this.smokeMat, this.markerMat, this.pulse.material as THREE.Material]) m.dispose()
    this.lens.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  // ---- The city -------------------------------------------------------------

  private place(o: THREE.Object3D, i: number) {
    const c = this.state!.city
    const { x, y } = xy(c, i)
    o.position.set(worldX(c, x), 0, worldZ(c, y))
  }

  /** Turns a building so its front faces a road. */
  private facing(i: number): number {
    const c = this.state!.city
    const { x, y } = xy(c, i)
    const ways = [1, 0, 3, 2].filter((k) => isRoad(c, x + DIRS[k][0], y + DIRS[k][1]))
    if (!ways.length) return 0
    const [dx, dy] = DIRS[ways[Math.floor(rand(i + 71)() * ways.length)]]
    return Math.atan2(dx, dy)
  }

  private syncLot(i: number, instant: boolean) {
    const cell = this.state!.city.cells[i]
    const old = this.lots[i]
    const site = !cell.built && cell.by === 'agent'
    const key = cell.road || !cell.zone ? '' : cell.built ? cell.zone : site ? 'site' : 'empty'
    if (old?.key === key) return
    if (!instant && cell.by === 'agent') this.recent.set(i, this.now + (cell.built ? 6 : 9))

    if (old?.part) this.scene.remove(old.part)
    if (old?.mesh) {
      const gone = old.mesh
      gone.material = this.paint
      const wasBuilding = old.key !== 'site' && old.key !== 'empty'
      if (instant || !wasBuilding) this.scene.remove(gone)
      else {
        this.anims.push({ mesh: gone, start: this.now, length: 1, kind: 'fall', done: () => this.scene.remove(gone) })
        this.dust(gone.position, 12)
      }
    }
    const lot: Lot = { key, zone: cell.zone, mesh: null, part: null, turn: this.facing(i) }
    this.lots[i] = lot
    if (!key) return
    const geometry =
      key === 'empty' ? this.models.get('empty', emptyLot)
        : key === 'site' ? this.models.get('site', buildingSite)
          : this.models.building(cell.zone!, i)
    lot.mesh = new THREE.Mesh(geometry, this.paint)
    lot.mesh.castShadow = key !== 'empty'
    lot.mesh.receiveShadow = true
    lot.mesh.rotation.y = lot.turn
    this.place(lot.mesh, i)
    this.scene.add(lot.mesh)
    if (key === 'site') {
      lot.part = new THREE.Mesh(this.models.get('crane', craneArm), this.paint)
      lot.part.castShadow = true
      lot.part.position.set(-0.4, 1.38, -0.38).applyAxisAngle(new THREE.Vector3(0, 1, 0), lot.turn).add(lot.mesh.position)
      this.scene.add(lot.part)
    }
    if (!instant && cell.built) {
      lot.mesh.scale.y = 0.01
      this.anims.push({ mesh: lot.mesh, start: this.now, length: 1.8, kind: 'rise' })
      this.dust(lot.mesh.position, 10)
    }
  }

  private syncPlan() {
    const { city, plan, leftOut, remove } = this.state!
    this.ghosts.clear()
    const going = new Set(remove)
    this.lots.forEach((lot, i) => {
      if (lot.mesh) lot.mesh.material = plan && going.has(i) ? this.doomed : this.paint
    })
    if (!plan) return
    for (const step of plan.steps) {
      if (leftOut.includes(step.item)) continue
      if (step.kind === 'bulldoze') {
        for (const i of step.cells) {
          if (!city.cells[i].road) continue
          const mesh = new THREE.Mesh(this.models.get('newRoad', () => new THREE.BoxGeometry(1, 0.05, 1)), this.doomed)
          this.place(mesh, i)
          mesh.position.y = 0.03
          this.ghosts.add(mesh)
        }
        continue
      }
      for (const i of step.cells) {
        const cell = city.cells[i]
        if (cell.road || (cell.built && cell.zone === step.zone)) continue
        const geometry = step.kind === 'road'
          ? this.models.get('newRoad', () => new THREE.BoxGeometry(1, 0.05, 1))
          : step.zone ? this.models.building(step.zone, i) : null
        if (!geometry) continue
        const mesh = new THREE.Mesh(geometry, this.ghost)
        mesh.rotation.y = this.facing(i)
        this.place(mesh, i)
        mesh.scale.setScalar(1.015)
        mesh.position.y = step.kind === 'road' ? 0.03 : 0.012
        mesh.renderOrder = 1
        this.ghosts.add(mesh)
      }
    }
  }

  private layStreets(city: City) {
    if (this.streets) {
      this.scene.remove(this.streets)
      this.streets.geometry.dispose()
    }
    this.streets = new THREE.Mesh(city.cells.some((c) => c.road) ? streetGeometry(city) : new THREE.BufferGeometry(), this.paint)
    this.streets.receiveShadow = true
    this.streets.castShadow = true
    this.scene.add(this.streets)
  }

  /** Plants everything that grows where nothing is built. */
  private plant(city: City) {
    for (const t of this.plants) {
      this.scene.remove(t)
      t.geometry.dispose()
      t.dispose()
    }
    this.plants = []
    const r = rand(5)
    const m = new THREE.Matrix4()
    const color = new THREE.Color()
    const grow = (g: THREE.BufferGeometry, spots: Spot[], shadow: boolean) => {
      const mesh = new THREE.InstancedMesh(g, this.flora, spots.length)
      spots.forEach((s, k) => {
        m.makeRotationY(r() * 6.28).scale(new THREE.Vector3(s.s, s.s * (0.85 + r() * 0.35), s.s)).setPosition(s.x, this.height(city, s.x, s.z), s.z)
        mesh.setMatrixAt(k, m)
        mesh.setColorAt(k, s.color)
      })
      mesh.castShadow = shadow
      mesh.receiveShadow = true
      this.scene.add(mesh)
      this.plants.push(mesh)
    }
    const cellAt = (x: number, z: number) => [Math.round(x + (city.w - 1) / 2), Math.round(z + (city.h - 1) / 2)]
    const inCity = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < city.w && cy < city.h
    const grows = (x: number, z: number) => {
      const [cx, cy] = cellAt(x, z)
      return !isRoad(city, cx, cy) && (!inCity(cx, cy) || !city.cells[cy * city.w + cx].zone)
    }
    const W = city.w + REACH * 1.5
    const H = city.h + REACH * 1.5

    // Trees: groves behind the houses, a few along the lanes, woods beyond.
    const round: Spot[] = []
    const slim: Spot[] = []
    const tree = (x: number, z: number, s: number) => {
      const poplar = r() < 0.24
      const kind = r()
      if (kind < 0.07) color.setHSL(0.985 + r() * 0.02, 0.75, 0.8) // blossom
      else if (kind < 0.15) color.setHSL(0.09 + r() * 0.03, 0.72, 0.55) // turning gold
      else color.setHSL(0.2 + r() * 0.08, 0.42 + r() * 0.16, 0.4 + r() * 0.12)
      ;(poplar ? slim : round).push({ x, z, s, color: color.clone() })
    }
    city.cells.forEach((cell, i) => {
      const { x, y } = xy(city, i)
      const X = worldX(city, x)
      const Z = worldZ(city, y)
      if (cell.road) {
        DIRS.forEach(([dx, dy]) => {
          if (!isRoad(city, x + dx, y + dy) && (x + y) % 2 !== 0 && r() < 0.5) tree(X + dx * 0.42, Z + dy * 0.42, 0.7 + r() * 0.3)
        })
      } else if (!cell.zone) for (let k = 0; k < 4; k++) tree(X + r() - 0.5, Z + r() - 0.5, 0.95 + r() * 0.9)
    })
    for (let k = 0; k < (this.small ? 260 : 520); k++) {
      const x = (r() - 0.5) * W
      const z = (r() - 0.5) * H
      const [cx, cy] = cellAt(x, z)
      if (inCity(cx, cy) || isRoad(city, cx, cy)) continue
      if (Math.sin(x * 0.7) + Math.cos(z * 0.9 + x * 0.2) < 0) continue // clearings
      tree(x, z, 1.1 + r() * 1.2)
    }
    grow(leafyTree(this.small ? 0.4 : 1), round, true)
    grow(poplarTree(this.small ? 0.4 : 1), slim, true)

    // Grass in tiles, so what is off screen is skipped. Thicker near the town.
    const tile = 8
    const per = this.small ? 26 : 110
    for (let tx = -W / 2; tx < W / 2; tx += tile)
      for (let tz = -H / 2; tz < H / 2; tz += tile) {
        const spots: Spot[] = []
        for (let k = 0; k < tile * tile * per; k++) {
          const x = tx + r() * tile
          const z = tz + r() * tile
          if (!grows(x, z)) continue
          const out = Math.max(Math.abs(x) - city.w / 2, Math.abs(z) - city.h / 2)
          if (r() < THREE.MathUtils.smoothstep(out, 2, 11) * 0.75) continue
          const s = 0.65 + r() * 0.7
          spots.push({ x, z, s, color: grassColor(x, z).offsetHSL((r() - 0.5) * 0.025, 0.07, r() * 0.05) })
        }
        if (spots.length) grow(grassTuft(rand(tx * 31 + tz + 900), 4, 0.08, true), spots, false)
      }

    // Wildflowers in drifts of one color.
    const petals = ['#fff6e4', '#f4b3c4', '#ffd767', '#bfa6e6', '#ee8b72']
    const blooms: Spot[] = []
    for (let d = 0; d < (this.small ? 90 : 300); d++) {
      const x = (r() - 0.5) * (city.w + 12)
      const z = (r() - 0.5) * (city.h + 12)
      const c = new THREE.Color(petals[Math.floor(r() * petals.length)])
      for (let k = 0; k < 14; k++) {
        const fx = x + (r() + r() - 1) * 0.6
        const fz = z + (r() + r() - 1) * 0.6
        if (grows(fx, fz)) blooms.push({ x: fx, z: fz, s: 0.9 + r() * 0.7, color: c })
      }
    }
    grow(wildflower(), blooms, false)
  }

  /** Pollen drifting in the light. */
  private makeMotes() {
    const r = rand(12)
    const n = 260
    const pos = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) pos.set([(r() - 0.5) * 24, 0.2 + r() * 2.2, (r() - 0.5) * 18], i * 3)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const color = new THREE.Color('#ffe3a0').multiplyScalar(1.5)
    return new THREE.Points(g, new THREE.PointsMaterial({ color, size: 0.022, transparent: true, opacity: 0.75, depthWrite: false }))
  }

  /** Flat under the city and its roads, rolling hills beyond. */
  private height(c: City, x: number, z: number): number {
    const out = Math.max(Math.abs(x) - c.w / 2, Math.abs(z) - c.h / 2)
    if (out <= 0.5) return 0
    let clear = 9
    for (let k = 0; k < c.w; k++) if (isRoad(c, k, -1) || isRoad(c, k, c.h)) clear = Math.min(clear, Math.abs(x - worldX(c, k)))
    for (let k = 0; k < c.h; k++) if (isRoad(c, -1, k) || isRoad(c, c.w, k)) clear = Math.min(clear, Math.abs(z - worldZ(c, k)))
    const rise = THREE.MathUtils.smoothstep(out, 1, 11) * THREE.MathUtils.smoothstep(clear, 0.9, 3)
    return rise * (1 + 0.6 * Math.sin(x * 0.45 + 1) + 0.5 * Math.cos(z * 0.5 + x * 0.15))
  }

  private terrain(c: City): THREE.Mesh {
    const w = c.w + 60
    const h = c.h + 60
    const g = new THREE.PlaneGeometry(w, h, w * 2, h * 2).rotateX(-Math.PI / 2)
    const pos = g.getAttribute('position')
    const colors = new Float32Array(pos.count * 3)
    const color = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      pos.setY(i, this.height(c, x, z) - 0.004)
      color.copy(grassColor(x, z))
      colors.set([color.r, color.g, color.b], i * 3)
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    g.computeVertexNormals()
    const mesh = new THREE.Mesh(g, this.paint)
    mesh.receiveShadow = true
    return mesh
  }

  // ---- Every frame ----------------------------------------------------------

  private frame(ms: number) {
    const dt = this.last ? Math.min(0.05, (ms - this.last) / 1000) : 0
    this.last = ms
    this.draw(dt)
  }

  private draw(dt: number) {
    if (!this.state) return
    this.now += dt
    this.traffic?.update(dt, this.now)
    this.runAnims()
    this.moveCranes()
    this.updatePuffs(dt)
    this.ghost.opacity = 0.55 + 0.1 * Math.sin(this.now * 3)
    this.aim(dt)
    this.wind.value = this.still ? 0 : this.now
    this.motes.position.set(Math.sin(this.now * 0.11) * 0.8, Math.sin(this.now * 0.4) * 0.12, Math.cos(this.now * 0.09) * 0.8)
    this.lens.render(this.scene, this.camera)
  }

  private runAnims() {
    this.anims = this.anims.filter((a) => {
      const t = Math.min(1, (this.now - a.start) / a.length)
      if (a.kind === 'rise') a.mesh.scale.y = Math.max(0.01, 1 - (1 - t) ** 3)
      else {
        a.mesh.scale.y = Math.max(0.01, 1 - t * t)
        a.mesh.rotation.z = Math.sin(t * 24) * 0.015
      }
      if (t < 1) return true
      a.done?.()
      return false
    })
  }

  private moveCranes() {
    this.lots.forEach((lot, i) => {
      if (lot.part) lot.part.rotation.y = lot.turn - 0.7 + Math.sin(this.now * 0.5 + i) * 0.7
    })
  }

  private dust(at: THREE.Vector3, n: number) {
    for (let k = 0; k < n && this.puffs.length < PUFFS; k++) {
      const a = (k / n) * Math.PI * 2 + Math.random()
      this.puffs.push({
        p: new THREE.Vector3(at.x + Math.cos(a) * 0.35, 0.06, at.z + Math.sin(a) * 0.35),
        v: new THREE.Vector3(Math.cos(a) * 0.3, 0.16 + Math.random() * 0.2, Math.sin(a) * 0.3),
        age: 0, life: 1.1 + Math.random() * 0.7, size: 0.035 + Math.random() * 0.035,
      })
    }
  }

  private updatePuffs(dt: number) {
    if (dt && this.now > this.smokeAt) {
      this.smokeAt = this.now + 0.8
      const up = new THREE.Vector3(0, 1, 0)
      this.lots.forEach((lot, i) => {
        const smoke = lot.mesh?.geometry.userData.smoke as THREE.Vector3 | undefined
        if (!smoke || lot.mesh!.scale.y < 1 || (i * 7) % 5 !== 0 || this.puffs.length > PUFFS - 30) return
        this.puffs.push({
          p: smoke.clone().applyAxisAngle(up, lot.turn).add(lot.mesh!.position),
          v: new THREE.Vector3(0.1, 0.2, -0.04),
          age: 0, life: 3.2, size: 0.05,
        })
      })
    }
    const m = new THREE.Matrix4()
    this.puffs = this.puffs.filter((q) => (q.age += dt) < q.life)
    this.puffs.forEach((q, k) => {
      q.p.addScaledVector(q.v, dt)
      const t = q.age / q.life
      const s = q.size * Math.min(1, 0.45 + t * 2.4) * Math.min(1, (1 - t) * 2.2)
      this.puffMesh.setMatrixAt(k, m.makeScale(s, s, s).setPosition(q.p))
    })
    this.puffMesh.count = this.puffs.length
    this.puffMesh.instanceMatrix.needsUpdate = true
  }

  /** Places the agent is working on now, in the order the camera visits them. */
  private places(): number[][] {
    const { city, plan, leftOut } = this.state!
    if (plan) return plan.steps.filter((s) => !leftOut.includes(s.item) && s.cells.length).map((s) => s.cells)
    const active: number[] = []
    this.recent.forEach((until, i) => {
      const cell = city.cells[i]
      const unfinished = cell.by === 'agent' && cell.zone !== null && !cell.built && touchesRoad(city, i)
      if (unfinished || until > this.now) active.push(i)
      else this.recent.delete(i)
    })
    const groups: number[][] = []
    for (const i of active.sort((a, b) => a - b)) {
      const { x, y } = xy(city, i)
      const near = groups.find((g) => g.some((j) => Math.abs(xy(city, j).x - x) + Math.abs(xy(city, j).y - y) <= 2))
      if (near) near.push(i)
      else groups.push([i])
    }
    return groups
  }

  private aim(dt: number) {
    const { city, scan } = this.state!
    const places = this.places()
    const to = new THREE.Vector3()
    let dist = 8.5
    let ring = 0
    let pace = 1.5
    if (places.length) {
      const key = (this.state!.plan?.id ?? 'built') + places.map((p) => p[0]).join()
      if (key !== this.focusKey) {
        this.focusKey = key
        this.focusStart = this.now
      }
      const cells = places[Math.floor((this.now - this.focusStart) / DWELL) % places.length]
      const pts = cells.map((i) => xy(city, i))
      const mean = (f: (p: { x: number; y: number }) => number) => pts.reduce((a, p) => a + f(p), 0) / pts.length
      to.set(worldX(city, mean((p) => p.x)), 0, worldZ(city, mean((p) => p.y)))
      const spread = Math.max(...pts.map((p) => Math.hypot(worldX(city, p.x) - to.x, worldZ(city, p.y) - to.z)))
      ring = spread + 0.85
      dist = 5.8 + spread * 1.5
    } else if (scan !== null) {
      this.focusKey = ''
      if (scan >= 0) {
        const hood = city.cells.flatMap((c, i) => (c.hood === scan && c.zone === 'resLow' ? [xy(city, i)] : []))
        if (hood.length) {
          const mid = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2
          to.set(worldX(city, mid(hood.map((p) => p.x))), 0, worldZ(city, mid(hood.map((p) => p.y))))
        }
        ring = 2.4
        dist = 10
        pace = 2.6
      } else dist = 15
    } else {
      this.focusKey = ''
      if (!this.still) to.set(Math.sin(this.now * 0.045 + 0.4) * 5.5 - 1, 0, Math.sin(this.now * 0.033) * 3)
    }

    const blend = this.still || !dt ? 1 : 1 - Math.exp(-dt * pace)
    const away = this.look.distanceTo(to)
    if (blend === 1) {
      this.look.copy(to)
      this.glide.set(0, 0, 0)
    } else {
      // A spring with no bounce: every move starts and ends gently.
      const pull = pace * 1.3
      this.glide.addScaledVector(to.clone().sub(this.look), pull * pull * dt).multiplyScalar(1 / (1 + 2 * pull * dt))
      this.look.addScaledVector(this.glide, dt)
    }
    // Pull back a little while travelling, and on narrow screens.
    const narrow = Math.min(1.7, Math.max(1, 1.25 / Math.max(0.5, (this.host.clientWidth - this.inset) / Math.max(1, this.host.clientHeight - this.insetBottom))))
    this.dist += ((dist + (this.still ? 0 : Math.min(3.5, away * 0.35))) * narrow - this.dist) * blend
    // The opening: from high in the haze, easing down into town.
    const settle = this.still ? 1 : 1 - (1 - Math.min(1, this.now / OPENING)) ** 3
    const range = this.dist * (1 + 0.9 * (1 - settle))
    const turn = 0.62 + (this.still ? 0 : Math.sin(this.now * 0.07) * 0.4)
    const pitch = 0.52 + 0.28 * (1 - settle)
    this.camera.position.set(
      this.look.x + Math.sin(turn) * Math.cos(pitch) * range,
      Math.sin(pitch) * range,
      this.look.z + Math.cos(turn) * Math.cos(pitch) * range,
    )
    // The haze starts beyond whatever the camera is looking at, however far back it is.
    const fog = this.scene.fog as THREE.Fog
    fog.near = range + 4
    fog.far = range + 29
    this.camera.lookAt(this.look.x, 0.3, this.look.z)

    this.marker.visible = ring > 0
    if (!ring) return
    this.marker.position.set(to.x, 0, to.z)
    this.marker.scale.set(ring, 1, ring)
    const beat = this.still ? 0 : (this.now % 1.6) / 1.6
    this.pulse.scale.setScalar(1 + beat * 0.55)
    ;(this.pulse.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - beat)
  }

  /** For checks in dev: what the scene is showing. */
  get info() {
    const { calls, triangles } = this.lens.drawn
    return { calls, triangles, cells: this.lots.length, sites: this.lots.filter((l) => l.key === 'site').length, ghosts: this.ghosts.children.length }
  }
}
