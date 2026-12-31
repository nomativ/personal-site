// Draws the sim's city in 3D and shows what the agent is doing in it.
// It only reads the city and the open plan; the sim and the chat stay in charge.
import * as THREE from 'three'
import { City, Plan, touchesRoad, xy } from '../sim'
import { buildingSite, craneArm, emptyLot, rand } from './models'
import { crumbling, dust, dustMaterial } from './dust'
import { lampMap } from './lamplight'
import { Edge, Lens, melting, windy } from './look'
import { landGeometry, plants, pondGeometry, rocks, setPieces } from './nature'
import { CORNER, halfSize, outskirts } from './outskirts'
import { ModelLibrary, ploughed } from './places'
import { Railway } from './railway'
import { DIRS, Traffic, Walkers, isRoad, parkedCars, streetGeometry, worldX, worldZ } from './streets'

export interface SceneState {
  city: City
  plan: Plan | null
  leftOut: number[]
  remove: number[]
  /** Set while the agent looks around: which neighborhood, or -1 for the whole city. */
  scan: number | null
}

interface Lot { key: string; mesh: THREE.Mesh | null; part: THREE.Mesh | null; turn: number }
interface Anim { mesh: THREE.Mesh; start: number; length: number; kind: 'rise' | 'fall'; done?: () => void }
interface Puff { p: THREE.Vector3; v: THREE.Vector3; age: number; life: number; size: number }

const HAZE = '#e6e2cc'
/** The light by day and by night. In between, everything is mixed. */
const color = (c: string) => new THREE.Color(c)
const DAY = { haze: color(HAZE), sun: color('#ffd08a'), sunlight: 4, sky: color('#c9d8f0'), ground: color('#a39a5c'), skylight: 1.55, motes: color('#ffe3a0').multiplyScalar(1.5) }
const NIGHT = { haze: color('#18232c'), sun: color('#a3bccd'), sunlight: 1.35, sky: color('#5f83a0'), ground: color('#1b2126'), skylight: 0.95, motes: color('#ffd58a').multiplyScalar(2.6) }
const DUSK = 5 // seconds from day to night
const CLEAR = 3.8 // seconds for a place to turn to dust and drift off
const PUFFS = 140
const OPENING = 8 // seconds the camera takes to settle
const DWELL = 6.5 // seconds the camera stays with each place

export class CityScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(34, 1, 0.5, 260)
  private models: ModelLibrary
  private wind = { value: 0 }
  private edge: Edge = { gone: { value: 0 }, here: { value: 1 }, night: { value: 0 }, time: this.wind, lamps: { value: null }, half: { value: new THREE.Vector2(1, 1) }, corner: { value: CORNER }, haze: { value: new THREE.Color(HAZE) } }
  private paint = melting(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), this.edge, 'paint')
  private ground = melting(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), this.edge, 'ground', true)
  private doomed = new THREE.MeshStandardMaterial({ vertexColors: true, color: '#ff9a88', emissive: '#c8382a', emissiveIntensity: 0.5, roughness: 0.9 })
  private ghost = new THREE.MeshStandardMaterial({ color: '#6fb4e8', emissive: '#3b8fd9', emissiveIntensity: 0.45, transparent: true, opacity: 0.55 })
  private grass = melting(windy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), this.wind, 0.16), this.edge, 'plants')
  private trees = melting(windy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), this.wind, 0.006), this.edge, 'plants') // barely stirring
  private water = new THREE.MeshStandardMaterial({ color: '#7fb3b8', roughness: 0.18, metalness: 0.1, transparent: true })
  /** Headlight beams: added to the ground's color, without touching the sharpness kept in alpha. */
  private light = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, fog: false, opacity: 0, visible: false,
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  })
  private sun = new THREE.DirectionalLight()
  private sky = new THREE.HemisphereLight()
  private dark = 0 // 0 is day, 1 is night
  private darkTo = 0
  private lens: Lens
  private passing: CityScene[] = [] // places turning to dust in front of this one
  private height = { value: 1 }
  private dustMat = dustMaterial(this.edge, this.sun, this.sky, this.height)
  private shade = crumbling(this.edge)
  private specks: THREE.Points | null = null // only while leaving
  private motes: THREE.Points
  private smokeMat = new THREE.MeshLambertMaterial({ color: '#fff6e6', transparent: true, opacity: 0.5 })
  private markerMat = new THREE.MeshBasicMaterial({ color: '#ffb04a', transparent: true, opacity: 0.9, depthWrite: false })
  private lots: Lot[] = []
  private ghosts = new THREE.Group()
  private marker = new THREE.Group()
  private pulse: THREE.Mesh
  private streets: THREE.Mesh | null = null
  private green: THREE.Mesh[] = [] // plants, ponds, benches: whatever isn't built on
  private beyond: THREE.InstancedMesh[] = [] // the scenery past the map
  private parked: THREE.InstancedMesh | null = null
  private walkers: Walkers | null = null
  private railway: Railway | null = null
  private traffic: Traffic | null = null
  private puffs: Puff[] = []
  private puffMesh: THREE.InstancedMesh
  private anims: Anim[] = []
  private recent = new Map<number, number>() // cells the agent changed, and until when they matter
  private state: SceneState | null = null
  private roadKey = ''
  private meadowKey = ''
  private lightKey = ''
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
  private shift = { x: 0, y: 0 } // where the view is centered now, easing toward the insets
  private near = 0 // 0 shows the whole place, 1 is down at street level
  private running = false
  private small: boolean
  private still: boolean

  /**
   * `from` is the scene on screen now, if there is one. This one takes over its renderer, models and
   * camera, stands behind it while it turns to dust, and disposes of it.
   */
  constructor(private host: HTMLElement, from?: CityScene) {
    this.small = window.matchMedia('(max-width: 767px)').matches
    this.still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    this.models = from?.models ?? new ModelLibrary()
    this.renderer = from?.renderer ?? new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.small ? 1.5 : 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.02
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%'
    host.appendChild(this.renderer.domElement)

    this.scene.background = new THREE.Color(HAZE)
    this.scene.fog = new THREE.Fog(HAZE, 13, 38)
    const { sun } = this
    sun.position.set(-25.5, 19.5, 12)
    sun.castShadow = true
    sun.shadow.mapSize.setScalar(this.small ? 2048 : 4096)
    Object.assign(sun.shadow.camera, { left: -23, right: 23, top: 18, bottom: -18, near: 1, far: 70 })
    sun.shadow.normalBias = 0.015
    sun.shadow.radius = 4.5
    this.scene.add(sun, this.sky)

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
    if (from) {
      from.setRunning(false)
      this.now = this.smokeAt = from.now
      this.look.copy(from.look)
      this.glide.copy(from.glide)
      this.dist = from.dist
      this.near = from.near
      this.shift = from.shift
      this.dark = from.dark
      this.passing = from.passing
      from.passing = []
      // Someone clicking fast: a place that has hardly shown is skipped, and the dust in front of it carries on.
      if (from.edge.here.value < 0.3) from.dispose(true)
      else {
        from.leave()
        this.passing.push(from)
        if (this.passing.length > 2) this.passing.shift()!.dispose(true)
      }
      this.scene.add(...this.passing.map((p) => p.scene))
      this.edge.here.value = 0
    }
    this.shine()
  }

  /** Starts turning to dust, inside the next place's scene and in its light. */
  private leave() {
    this.recent.clear()
    this.state = { ...this.state!, plan: null, scan: null }
    this.syncPlan()
    const { city } = this.state
    const things = this.scene.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh && (o.material === this.paint || o.material === this.trees))
    this.specks = dust(things, { x: city.w / 2 + 4, z: city.h / 2 + 4 }, this.dustMat, this.small)
    for (const o of [this.sun, this.sky, this.marker, this.puffMesh, this.motes]) o.visible = false
    this.scene.children.forEach((o) => {
      if (o instanceof THREE.Mesh && o.material === this.ground) o.position.y = 0.003 // just above the next land
    })
    this.softenShadows()
    this.scene.add(this.specks)
  }

  private softenShadows(on = true) {
    this.scene.children.forEach((o) => (o.customDepthMaterial = on ? this.shade : undefined))
  }

  /** One frame of turning to dust. False once there is nothing left. */
  private pass(dt: number): boolean {
    this.now += dt
    this.wind.value = this.now
    this.edge.gone.value = Math.min(1, this.edge.gone.value + dt / CLEAR)
    this.water.opacity = Math.min(this.water.opacity, Math.max(0, 1 - this.edge.gone.value * 2))
    this.move(dt)
    this.shine()
    return this.edge.gone.value < 1
  }

  private makeWay(dt: number) {
    if (!this.passing.length) return
    this.passing = this.passing.filter((p) => {
      if (!this.still && p.pass(dt)) return true
      p.dispose(true)
      return false
    })
    const here = Math.min(...this.passing.map((p) => p.edge.gone.value - 0.04), 1)
    this.edge.here.value = this.passing.length ? here : 1
    this.water.opacity = THREE.MathUtils.smoothstep(this.edge.here.value, 0.3, 0.7)
    this.shine()
    if (!this.passing.length) this.softenShadows(false)
  }

  setNight(on: boolean, instant = false) {
    this.passing.forEach((p) => (p.darkTo = on ? 1 : 0))
    this.darkTo = on ? 1 : 0
    if (instant || this.still) this.dark = this.darkTo
    this.shine()
    if (!this.running) this.draw(0)
  }

  /** Sets every light for the time of day. */
  private shine() {
    const k = THREE.MathUtils.smoothstep(this.dark, 0, 1)
    const mix = (a: number, b: number) => a + (b - a) * k
    this.edge.night.value = k
    for (const c of [this.edge.haze.value, this.scene.background as THREE.Color, this.scene.fog!.color]) c.lerpColors(DAY.haze, NIGHT.haze, k)
    this.sun.color.lerpColors(DAY.sun, NIGHT.sun, k)
    this.sun.intensity = mix(DAY.sunlight, NIGHT.sunlight)
    this.sky.color.lerpColors(DAY.sky, NIGHT.sky, k)
    this.sky.groundColor.lerpColors(DAY.ground, NIGHT.ground, k)
    this.sky.intensity = mix(DAY.skylight, NIGHT.skylight)
    this.light.opacity = k * (1 - this.edge.gone.value) ** 2 * this.edge.here.value
    this.light.visible = k > 0
    const motes = this.motes.material as THREE.PointsMaterial
    motes.color.lerpColors(DAY.motes, NIGHT.motes, k)
    motes.size = mix(0.022, 0.034)
  }

  /** Pixels covered by the chat on the right and at the bottom, so the action stays in the clear part. */
  resize(inset: number, insetBottom = 0) {
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    if (!w || !h) return
    this.inset = inset
    this.insetBottom = insetBottom
    // Full-screen on a big display needs no more than about 4 million pixels.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.small ? 1.5 : 2, Math.max(1, Math.sqrt(4e6 / (w * h)))))
    this.renderer.setSize(w, h, false)
    this.lens.resize(w, h)
    for (const p of [this, ...this.passing]) p.height.value = h * this.renderer.getPixelRatio()
    this.camera.aspect = w / h
    if (!this.running) this.draw(0)
  }

  setState(next: SceneState) {
    const first = !this.state
    const before = this.state
    this.state = next
    const { city } = next
    const farm = city.area === 'farmland'
    // Country lanes have fences beside the fields, so they follow those too.
    const roadKey = city.cells.map((c) => (c.road ? 1 : farm && c.zone === 'ind' ? 2 : 0)).join('')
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
    const lightKey = city.cells.map((c) => (c.road ? 2 : c.built ? 1 : 0)).join('')
    if (lightKey !== this.lightKey) {
      this.lightKey = lightKey
      this.edge.lamps.value?.dispose()
      this.edge.lamps.value = lampMap(city)
    }
    if (first) {
      const land = new THREE.Mesh(landGeometry(city), this.ground)
      const stones = new THREE.Mesh(rocks(city), this.paint)
      land.receiveShadow = stones.receiveShadow = true
      const half = halfSize(city)
      this.edge.half.value.set(half.x, half.z)
      const cars = { town: 44, downtown: 80, farmland: 12 }[city.area]
      this.traffic = new Traffic(city, this.paint, this.light, this.small ? Math.ceil(cars * 0.6) : cars)
      this.scene.add(land, stones, ...this.traffic.meshes)
    }
    this.traffic?.setCity(city)
    // A new city object from Start over must not look like the agent's work.
    const byAgent = (c: City) => c.cells.some((cell) => cell.by === 'agent')
    const restarted = before !== null && (city.week < before.city.week || (byAgent(before.city) && !byAgent(city)))
    if (restarted) this.recent.clear()
    city.cells.forEach((_, i) => this.syncLot(i, first || restarted))
    this.syncPlan()
    if (this.passing.length) this.softenShadows()
    if (!this.running) this.draw(0)
  }

  setRunning(on: boolean) {
    if (on === this.running) return
    this.running = on
    this.last = 0
    this.renderer.setAnimationLoop(on ? (t) => this.frame(t) : null)
  }

  /** `handedOn`: the next place has taken over the renderer and the models. */
  dispose(handedOn = false) {
    this.setRunning(false)
    this.scene.removeFromParent() // it may still be passing in front of another place
    this.passing.forEach((p) => p.dispose(true))
    this.edge.lamps.value?.dispose()
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose()
      if (o instanceof THREE.InstancedMesh) o.dispose()
      if (o instanceof THREE.DirectionalLight) o.dispose()
    })
    for (const m of [this.paint, this.ground, this.dustMat, this.shade, this.grass, this.trees, this.water, this.light, this.motes.material as THREE.Material, this.doomed, this.ghost, this.smokeMat, this.markerMat, this.pulse.material as THREE.Material]) m.dispose()
    this.lens.dispose()
    if (handedOn) return
    this.models.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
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
    const { area, cells } = this.state!.city
    const cell = cells[i]
    const old = this.lots[i]
    const site = !cell.built && cell.by === 'agent'
    const key = cell.road || !cell.zone ? '' : cell.built ? cell.zone : area === 'farmland' && cell.zone === 'ind' ? 'soil' : site ? 'site' : 'empty'
    if (old?.key === key) return
    if (!instant && cell.by === 'agent') this.recent.set(i, this.now + (cell.built ? 6 : 9))

    if (old?.part) this.scene.remove(old.part)
    if (old?.mesh) {
      const gone = old.mesh
      gone.material = this.paint
      const wasBuilding = !['site', 'soil', 'empty'].includes(old.key)
      if (instant || !wasBuilding) this.scene.remove(gone)
      else {
        this.anims.push({ mesh: gone, start: this.now, length: 1, kind: 'fall', done: () => this.scene.remove(gone) })
        this.dust(gone.position, 12)
      }
    }
    const lot: Lot = { key, mesh: null, part: null, turn: this.facing(i) }
    this.lots[i] = lot
    if (!key) return
    const geometry =
      key === 'empty' ? this.models.get('empty', emptyLot)
        : key === 'soil' ? this.models.get('soil', ploughed)
          : key === 'site' ? this.models.get('site', buildingSite)
            : this.models.building(this.state!.city, i, cell.zone!)
    if (geometry.userData.fixed) lot.turn = 0
    lot.mesh = new THREE.Mesh(geometry, this.paint)
    lot.mesh.castShadow = key !== 'empty' && key !== 'soil'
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
          : step.zone ? this.models.building(city, i, step.zone) : null
        if (!geometry) continue
        const mesh = new THREE.Mesh(geometry, this.ghost)
        mesh.rotation.y = geometry.userData.fixed ? 0 : this.facing(i)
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
    for (const old of [this.parked, this.walkers?.mesh, ...(this.railway?.meshes ?? [])]) {
      if (!old) continue
      this.scene.remove(old)
      old.geometry.dispose()
      if (old instanceof THREE.InstancedMesh) old.dispose()
    }
    this.parked = parkedCars(city, this.paint)
    this.walkers = new Walkers(city, this.paint, this.small)
    this.railway = new Railway(city, this.paint)
    this.scene.add(this.parked, this.walkers.mesh, ...this.railway.meshes)
  }

  /** Fills whatever isn't built on: plants, ponds, benches. */
  private plant(city: City) {
    for (const t of this.green) {
      this.scene.remove(t)
      t.geometry.dispose()
      if (t instanceof THREE.InstancedMesh) t.dispose()
    }
    this.scene.remove(...this.beyond)
    this.beyond.forEach((b) => b.dispose())
    this.beyond = outskirts(city, this.models, this.paint)
    this.scene.add(...this.beyond)
    this.green = plants(city, this.trees, this.grass, this.small)
    const add = (g: THREE.BufferGeometry | null, m: THREE.Material) => {
      if (!g) return
      const mesh = new THREE.Mesh(g, m)
      mesh.receiveShadow = true
      mesh.castShadow = m === this.paint
      this.green.push(mesh)
    }
    add(pondGeometry(city), this.water)
    add(setPieces(city), this.paint)
    this.scene.add(...this.green)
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

  // ---- Every frame ----------------------------------------------------------

  private frame(ms: number) {
    const dt = this.last ? Math.min(0.05, (ms - this.last) / 1000) : 0
    this.last = ms
    this.draw(dt)
  }

  private draw(dt: number) {
    if (!this.state) return
    this.now += dt
    this.makeWay(dt)
    this.move(dt)
    this.runAnims()
    this.moveCranes()
    this.updatePuffs(dt)
    this.ghost.opacity = 0.55 + 0.1 * Math.sin(this.now * 3)
    this.aim(dt)
    this.wind.value = this.still ? 0 : this.now
    this.motes.position.set(Math.sin(this.now * 0.11) * 0.8, Math.sin(this.now * 0.4) * 0.12, Math.cos(this.now * 0.09) * 0.8)
    this.lens.render(this.scene, this.camera, this.dist, this.edge.night.value)
  }

  /** Traffic, people, trains, and nightfall. */
  private move(dt: number) {
    this.traffic?.update(dt, this.now)
    this.walkers?.update(dt, this.now)
    this.railway?.update(dt)
    if (this.dark === this.darkTo) return
    const step = dt / DUSK
    this.dark += Math.max(-step, Math.min(step, this.darkTo - this.dark))
    this.shine()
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
    if (this.passing.length) return // enough in the air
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
    if (dt && this.now > this.smokeAt && !this.passing.length) {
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

  /** How far back the camera must stand to see the whole place, and the pixels to shift the view to center it. */
  private fit(turn: number, pitch: number) {
    const { city } = this.state!
    const tall = city.area === 'downtown' ? 3 : 0.6
    const w = Math.max(1, this.host.clientWidth)
    const h = Math.max(1, this.host.clientHeight)
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))
    const BAR = 56 // the stats and tabs along the top
    const across = tan * ((w - this.inset) / h) * (w < h ? 1.3 : 1)
    const up = tan * Math.max(0.3, (h - this.insetBottom - BAR) / h) * 1.15
    const back = new THREE.Vector3(Math.sin(turn) * Math.cos(pitch), Math.sin(pitch), Math.cos(turn) * Math.cos(pitch))
    const right = new THREE.Vector3(0, 1, 0).cross(back).normalize()
    const top = back.clone().cross(right)
    const pts: [number, number, number][] = []
    // The map reaches the sides of the screen; the scenery runs on past them.
    for (const x of [-1, 1]) for (const z of [-1, 1]) for (const y of [0, tall]) {
      const p = new THREE.Vector3((x * city.w) / 2, y, (z * city.h) / 2)
      pts.push([p.dot(right), p.dot(top), p.dot(back)])
    }
    const box = (d: number) => {
      const xs = pts.map(([a, , b]) => a / (d - b))
      const ys = pts.map(([, a, b]) => a / (d - b))
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    }
    let near = Math.max(...pts.map((p) => p[2])) + 1
    let far = 200
    for (let k = 0; k < 18; k++) {
      const d = (near + far) / 2
      const [l, r, b, t] = box(d)
      if (r - l <= across * 2 && t - b <= up * 2) far = d
      else near = d
    }
    const [l, r, b, t] = box(far)
    const px = h / 2 / tan
    return { dist: far, x: ((l + r) / 2) * px, y: -((t + b) / 2) * px - BAR / 2 }
  }

  private aim(dt: number) {
    const { city, scan } = this.state!
    const places = this.places()
    const to = new THREE.Vector3()
    let dist = 0
    let ring = 0
    let pace = 1.3
    let close = 1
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
      dist = 6.6 + spread * 1.5
    } else if (scan !== null) {
      this.focusKey = ''
      if (scan >= 0) {
        const hood = city.cells.flatMap((c, i) => (c.hood === scan && c.zone ? [xy(city, i)] : []))
        if (hood.length) {
          const mid = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2
          to.set(worldX(city, mid(hood.map((p) => p.x))), 0, worldZ(city, mid(hood.map((p) => p.y))))
        }
        ring = 2.4
        dist = 10.5
        pace = 2.4
      } else close = 0
    } else {
      this.focusKey = ''
      close = 0
    }

    const w = this.host.clientWidth
    const h = this.host.clientHeight
    const portrait = w - this.inset < h - this.insetBottom
    // At rest the camera swings slowly around the place. Tall screens look along its length.
    const turn = (portrait ? 1.2 : 0.62) + (this.still ? 0 : Math.sin(this.now * 0.05) * 0.42)
    const high = portrait ? 0.74 : 0.6
    let [cx, cy] = [0, 0]
    if (!close) ({ dist, x: cx, y: cy } = this.fit(turn, high))

    const blend = this.still || (!dt && !this.passing.length) ? 1 : 1 - Math.exp(-dt * pace)
    if (blend === 1) {
      this.look.copy(to)
      this.glide.set(0, 0, 0)
    } else {
      // A spring with no bounce: every move starts and ends gently.
      const pull = pace * 1.3
      this.glide.addScaledVector(to.clone().sub(this.look), pull * pull * dt).multiplyScalar(1 / (1 + 2 * pull * dt))
      this.look.addScaledVector(this.glide, dt)
    }
    // On narrow screens, stand back far enough to see around the place at work.
    if (close && city.area === 'downtown') dist += 3
    if (close) dist *= Math.min(1.7, Math.max(1, 1.25 / Math.max(0.5, (w - this.inset) / Math.max(1, h - this.insetBottom))))
    this.dist += (dist - this.dist) * blend
    this.near += (close - this.near) * blend
    this.shift.x += (this.inset / 2 + cx - this.shift.x) * blend
    this.shift.y += (this.insetBottom / 2 + cy - this.shift.y) * blend
    this.camera.setViewOffset(w, h, this.shift.x, this.shift.y, w, h)
    // The opening: from high in the haze, easing down toward the land.
    const settle = this.still ? 1 : 1 - (1 - Math.min(1, this.now / OPENING)) ** 3
    const range = this.dist * (1 + 0.45 * (1 - settle))
    const street = city.area === 'downtown' ? 0.86 : 0.54 // look down between the towers
    const pitch = high + (street - high) * this.near + 0.2 * (1 - settle)
    this.camera.position.set(
      this.look.x + Math.sin(turn) * Math.cos(pitch) * range,
      Math.sin(pitch) * range,
      this.look.z + Math.cos(turn) * Math.cos(pitch) * range,
    )
    // The haze starts beyond whatever the camera is looking at, however far back it is.
    const fog = this.scene.fog as THREE.Fog
    fog.near = range + 6
    fog.far = range + 75
    this.camera.lookAt(this.look.x, 0.3 * this.near, this.look.z)

    this.marker.visible = ring > 0
    if (!ring) return
    this.marker.position.set(to.x, 0, to.z)
    this.marker.scale.set(ring, 1, ring)
    const beat = this.still ? 0 : (this.now % 1.6) / 1.6
    this.pulse.scale.setScalar(1 + beat * 0.55)
    ;(this.pulse.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - beat)
  }
}
