// The buildings and fields of each place: which model stands on which lot.
import * as THREE from 'three'
import { Area, City, Zone, touchesRoad, xy } from '../sim'
import {
  Builder, GLASS, GLOW, GRASS, LOT_TOP, Rand, TRIM, Tint, apartments, factory, house, pick, rand, shop, vary, windows,
} from './models'

const PAVING = '#cbbfa8'
/** Offices by day: mostly sky in the glass, a light on here and there. */
const OFFICE_GLASS: Tint[] = ['#7fa3ae', '#8fb3ba', '#6f929f', '#9cbcc0', '#7698a6', '#86aab2', GLOW]

/** Street-level shopfront across the front of a building. */
function storefront(b: Builder, r: Rand, w: number, front: number) {
  const cloth = pick(r, ['#c8604a', '#4f7f9a', '#5f9070', '#d9a24a', '#7d6494'])
  for (let i = -1; i <= 1; i++) b.box(w / 3 - 0.05, 0.12, 0.014, (i * w) / 3, 0.015, front, i ? GLOW : '#4b626c')
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Matrix4().makeRotationX(0.45).setPosition(-w / 2 + (i + 0.5) * (w / 6), 0.158, front + 0.035)
    b.add(new THREE.BoxGeometry(w / 6, 0.01, 0.09), i % 2 ? TRIM : cloth, m)
  }
}

function waterTank(b: Builder, x: number, y: number, z: number) {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.01, 0.08, 0.01, x + sx * 0.035, y, z + sz * 0.035, '#6b5a4a')
  b.cyl(0.055, 0.058, 0.11, x, y + 0.07, z, '#9a7350', 12).cyl(0.004, 0.062, 0.04, x, y + 0.18, z, '#7d5b40', 12)
}

function roofGarden(b: Builder, r: Rand, w: number, d: number, y: number, z: number) {
  b.box(w * 0.5, 0.02, d * 0.5, -w * 0.12, y, z, '#8a6f52')
  b.at(0, y + 0.015, z)
  for (let i = 0; i < 4; i++) b.bush(r, -w * 0.3 + i * w * 0.12, (i % 2 ? 1 : -1) * d * 0.12, 0.04, i === 1)
  b.at(0, LOT_TOP, 0)
}

/** Office buildings in four manners: glass, stepped stone, banded, and brick loft. */
function office(seed: number, tall: boolean) {
  const r = rand(seed + 501)
  const b = new Builder()
  const step = 0.185
  const floors = tall ? 12 + Math.floor(r() * 7) : 4 + Math.floor(r() * 3)
  b.box(1, LOT_TOP, 1, 0, 0, 0, PAVING)
  b.at(0, LOT_TOP, 0)
  const z = -0.05
  const w = 0.84
  const d = 0.8
  const style = seed % 4
  const h = floors * step + 0.05
  if (style === 0) {
    const tint = pick(r, ['#5f8794', '#6a8f8c', '#7390a4'])
    const low = Math.ceil(floors * 0.6)
    const parts: [number, number, number, number][] = tall ? [[w, d, 0, low], [w * 0.74, d * 0.74, low, floors - low]] : [[w, d, 0, floors]]
    for (const [pw, pd, from, count] of parts) {
      b.box(pw, count * step + 0.04, pd, 0, from * step, z, tint, new THREE.Color(tint).offsetHSL(0, 0, 0.1))
      windows(b, r, pw, pd, z, from * step + 0.04 + (from ? 0 : step), count - (from ? 0 : 1), step, [0.1, 0.13], 0.125, false, 0, OFFICE_GLASS)
      for (let i = 0; i <= 6; i++) for (const s of [-1, 1]) b.box(0.012, count * step, 0.02, -pw / 2 + (i / 6) * pw, from * step, z + (s * pd) / 2, '#dfe3dc')
      b.box(pw + 0.02, 0.03, pd + 0.02, 0, (from + count) * step + 0.03, z, '#dfe3dc')
    }
    storefront(b, r, w, z + d / 2 + 0.01)
    if (tall) b.box(0.24, 0.1, 0.2, 0.04, h, z, '#b9bdb8').cyl(0.004, 0.009, 0.42, -0.1, h, z, '#8f9591', 6)
    else roofGarden(b, r, w, d, h, z)
  } else if (style === 1) {
    const stone = pick(r, ['#dfcfb0', '#d3b795', '#c9b8a4'])
    const cuts = tall ? [0.5, 0.8, 1] : [1]
    let from = 0
    cuts.forEach((c, k) => {
      const to = Math.round(floors * c)
      const s = 1 - k * 0.2
      b.box(w * s, (to - from) * step + 0.03, d * s, 0, from * step, z, stone)
      windows(b, r, w * s, d * s, z, from * step + 0.05 + (from ? 0 : step), to - from - (from ? 0 : 1), step, [0.06, 0.1], 0.115, false, 0, OFFICE_GLASS)
      b.box(w * s + 0.035, 0.03, d * s + 0.035, 0, to * step + 0.01, z, TRIM)
      from = to
    })
    storefront(b, r, w, z + d / 2 + 0.01)
    if (tall) b.box(0.2, 0.14, 0.2, 0, h, z, stone).cyl(0.006, 0.12, 0.34, 0, h + 0.14, z, '#6f9a8a', 8).blob(0.016, 0, h + 0.49, z, '#e2b04a')
    else waterTank(b, 0.2, h - 0.01, z - 0.15)
  } else if (style === 2) {
    const slab = pick(r, ['#efe6d4', '#e2d9cc', '#d8d6cc'])
    b.box(w - 0.05, h, d - 0.05, 0, 0, z, '#64808a', '#86a2a8')
    for (let f = 1; f <= floors; f++) b.box(w + 0.02, 0.055, d + 0.02, 0, f * step - 0.03, z, slab)
    for (let f = 1; f < floors; f++)
      for (let i = 0; i < 5; i++) if (r() < 0.18) b.box(0.13, 0.11, 0.01, -0.32 + i * 0.16, f * step + 0.04, z + d / 2 - 0.022, GLOW)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.05, h, 0.05, (sx * w) / 2 - sx * 0.02, 0, z + (sz * d) / 2 - sz * 0.02, slab)
    storefront(b, r, w - 0.06, z + d / 2 + 0.005)
    roofGarden(b, r, w, d, h + 0.02, z)
    b.box(0.2, 0.09, 0.18, 0.22, h, z - 0.18, '#b9bdb8')
  } else {
    const brick = pick(r, ['#b4654a', '#a9563f', '#c08a62', '#8f6a5a'])
    b.box(w, h, d, 0, 0, z, brick)
    windows(b, r, w, d, z, step + 0.05, floors - 1, step, [0.075, 0.105], 0.135, true, 0, OFFICE_GLASS)
    for (let f = 2; f < floors; f += 3) b.box(w + 0.015, 0.014, d + 0.015, 0, f * step + 0.012, z, TRIM)
    b.box(w + 0.05, 0.05, d + 0.05, 0, h - 0.02, z, TRIM).box(w - 0.04, 0.01, d - 0.04, 0, h + 0.025, z, '#a89c89')
    storefront(b, r, w, z + d / 2 + 0.01)
    waterTank(b, -0.2, h + 0.03, z + 0.1)
    b.box(0.16, 0.07, 0.12, 0.18, h + 0.03, z - 0.1, '#b9bdb8')
  }
  return b.build()
}

/** A row house with a stoop and a cornice. */
function brownstone(seed: number) {
  const r = rand(seed + 601)
  const b = new Builder()
  const step = 0.19
  b.box(1, LOT_TOP, 1, 0, 0, 0, PAVING)
  b.at(0, LOT_TOP, 0)
  for (const s of [-1, 1]) {
    const floors = 3 + Math.floor(r() * 2)
    const h = floors * step + 0.08
    const wall = pick(r, ['#a86a50', '#8f5c4a', '#c99a72', '#b9785c', '#d6bd98'])
    const x = s * 0.24
    b.box(0.47, h, 0.62, x, 0, -0.12, wall)
    b.at(x, LOT_TOP, 0)
    windows(b, r, 0.47, 0.62, -0.12, 0.13, floors, step, [0.07, 0.115], 0.14, true, 1)
    b.box(0.09, 0.15, 0.02, 0.12, 0.06, 0.19, pick(r, ['#3f5f5a', '#7d3a30', '#3d4b6a']))
    for (const wx of [-0.12, -0.01]) b.box(0.07, 0.11, 0.016, wx, 0.08, 0.19, GLOW)
    for (let i = 0; i < 4; i++) b.box(0.12, 0.015, 0.035, 0.12, 0.045 - i * 0.015, 0.215 + i * 0.03, '#d6cab2')
    b.box(0.5, 0.035, 0.04, 0, h - 0.02, 0.2, TRIM).box(0.42, 0.01, 0.56, 0, h, -0.12, '#a89c89')
    b.box(0.06, 0.09, 0.06, -0.14, h, -0.25, wall)
    b.bush(r, -0.1, 0.28, 0.05, true)
    b.at(0, LOT_TOP, 0)
  }
  b.box(0.94, 0.05, 0.008, 0, 0, 0.37, '#4d5552')
  return b.build()
}

function farmhouse(seed: number) {
  const r = rand(seed + 701)
  const b = new Builder()
  const wall = pick(r, ['#f3ecdc', '#ede0c4', '#dfe3dc'])
  const roof = pick(r, ['#a9543f', '#7b8288', '#96604a'])
  b.box(1, LOT_TOP, 1, 0, 0, 0, GRASS)
  b.at(-0.08, LOT_TOP, 0)
  b.box(0.46, 0.4, 0.34, 0, 0, -0.12, wall)
  windows(b, r, 0.46, 0.34, -0.12, 0.08, 2, 0.19, [0.06, 0.085], 0.14)
  b.gable(0.46, 0.17, 0.34, 0.4, -0.12, roof, wall)
  // A porch along the front, and a wing.
  b.box(0.52, 0.02, 0.15, 0, 0, 0.12, '#c9ab7c').box(0.54, 0.014, 0.18, 0, 0.17, 0.12, roof)
  for (const x of [-0.24, -0.08, 0.08, 0.24]) b.box(0.013, 0.17, 0.013, x, 0, 0.19, TRIM)
  b.box(0.075, 0.14, 0.02, 0, 0.02, 0.052, '#a9543f')
  b.box(0.055, 0.32, 0.055, 0.13, 0.36, -0.16, '#b07a62')
  b.at(0.26, LOT_TOP, -0.12, Math.PI / 2).box(0.26, 0.19, 0.24, 0, 0, 0, wall).gable(0.26, 0.1, 0.24, 0.19, 0, roof, wall)
  // A kitchen garden and a washing line.
  b.at(0, LOT_TOP, 0).box(0.26, 0.012, 0.2, 0.3, 0, 0.3, '#8a6a48')
  for (let i = 0; i < 3; i++) for (let k = 0; k < 4; k++) b.blob(0.017, 0.2 + k * 0.065, 0.02, 0.235 + i * 0.065, pick(r, ['#6f9440', '#8bab4f', '#c96a4a']), 0.8)
  for (const x of [-0.4, -0.12]) b.box(0.01, 0.13, 0.01, x, 0, -0.41, '#8a6f52')
  b.box(0.28, 0.003, 0.003, -0.26, 0.125, -0.41, '#efe6d4')
  for (let i = 0; i < 3; i++) b.box(0.05, 0.05, 0.004, -0.34 + i * 0.075, 0.074, -0.41, pick(r, ['#f3efe6', '#8fb0bd', '#d98a7a']))
  b.bush(r, -0.36, 0.24, 0.05, true).bush(r, -0.38, -0.2, 0.07)
  for (let i = 0; i < 70; i++) {
    const x = (r() - 0.5) * 0.94
    const z = (r() - 0.5) * 0.94
    if (x > 0.15 && z > 0.18) continue
    b.tuft(r, x, z, 0.035 + r() * 0.03)
  }
  const g = b.build()
  g.userData.smoke = new THREE.Vector3(0.05, 0.75, -0.16)
  return g
}

/** A barn-red farm shop with produce out front. */
function farmShop(seed: number) {
  const r = rand(seed + 801)
  const b = new Builder()
  b.box(1, LOT_TOP, 1, 0, 0, 0, '#c4ad84')
  b.at(0, LOT_TOP, 0).box(0.7, 0.26, 0.42, 0, 0, -0.18, '#b4593f')
  b.gable(0.7, 0.2, 0.42, 0.26, -0.18, '#8b8f8a', '#b4593f')
  b.box(0.5, 0.16, 0.014, 0, 0.02, 0.03, '#6b4a35')
  for (const x of [-0.12, 0.12]) b.box(0.2, 0.12, 0.02, x, 0.04, 0.03, GLOW)
  b.box(0.34, 0.06, 0.02, 0, 0.2, 0.034, TRIM)
  for (let i = 0; i < 9; i++) {
    const m = new THREE.Matrix4().makeRotationX(0.4).setPosition(-0.3 + i * 0.075, 0.19, 0.11)
    b.add(new THREE.BoxGeometry(0.075, 0.01, 0.17), i % 2 ? TRIM : '#6f9a6a', m)
  }
  for (let i = 0; i < 4; i++) {
    const x = -0.27 + i * 0.18
    b.box(0.14, 0.06, 0.09, x, 0, 0.17, '#a67c4b')
    const fruit = ['#d9703c', '#c9483d', '#8fae4a', '#e5b84c'][i]
    for (let k = 0; k < 8; k++) b.blob(0.017, x - 0.05 + (k % 4) * 0.033, 0.07, 0.15 + Math.floor(k / 4) * 0.035, vary(r, fruit, 0.1))
  }
  for (let i = 0; i < 7; i++) b.blob(0.026 + r() * 0.012, -0.36 + r() * 0.2, 0.022, 0.32 + r() * 0.1, vary(r, '#dd7f3a', 0.1), 0.78)
  hayBale(b, 0.33, 0.34)
  return b.build()
}

function hayBale(b: Builder, x: number, z: number) {
  const m = new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(x, 0.055, z)
  b.add(new THREE.CylinderGeometry(0.058, 0.058, 0.11, 14), '#d9b863', m)
  for (const s of [-1, 1]) b.add(new THREE.CylinderGeometry(0.035, 0.035, 0.002, 12), '#c29d4c', new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(x, 0.055, z + s * 0.0555))
}

function soil(b: Builder, color: Tint = '#93704a') {
  b.box(1, 0.016, 1, 0, 0, 0, color)
  for (let i = 0; i < 8; i++) b.box(1, 0.012, 0.06, 0, 0.012, -0.4375 + i * 0.125, vary(rand(i + 5), '#a37d54', 0.04))
}

/** Rows of one crop. Fields all run the same way, so neighbors join up. */
const CROPS: Record<string, (b: Builder, r: Rand) => void> = {
  wheat(b, r) {
    soil(b, '#b3935a')
    for (let i = 0; i < 8; i++) for (let k = 0; k < 16; k++) b.tuft(r, -0.47 + k * 0.0625, -0.4375 + i * 0.125 + (r() - 0.5) * 0.05, 0.1 + r() * 0.025, '#b8943f', '#f0d27a')
  },
  corn(b, r) {
    soil(b)
    for (let i = 0; i < 8; i++)
      for (let k = 0; k < 10; k++) {
        const x = -0.45 + k * 0.1
        const z = -0.4375 + i * 0.125
        b.tuft(r, x, z, 0.15 + r() * 0.03, '#527a34', '#8db553')
        if (r() < 0.5) b.box(0.012, 0.03, 0.012, x, 0.08 + r() * 0.02, z, '#e8c553')
      }
  },
  cabbage(b, r) {
    soil(b)
    for (let i = 0; i < 8; i++) for (let k = 0; k < 9; k++) b.blob(0.03 + r() * 0.008, -0.445 + k * 0.111, 0.03, -0.4375 + i * 0.125, vary(r, i % 4 < 2 ? '#7fa866' : '#8d6f96', 0.09), 0.7, '#b7cf8f')
  },
  sunflower(b, r) {
    soil(b)
    for (let i = 0; i < 8; i++)
      for (let k = 0; k < 9; k++) {
        const x = -0.445 + k * 0.111
        const z = -0.4375 + i * 0.125
        const h = 0.11 + r() * 0.03
        b.tuft(r, x, z, h * 0.8, '#527a34', '#7da34a').box(0.006, h, 0.006, x, 0, z, '#6f8f3c')
        b.add(new THREE.CylinderGeometry(0.03, 0.03, 0.008, 9), '#f2bf3a', new THREE.Matrix4().makeRotationX(0.9).setPosition(x, h, z))
        b.add(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 8), '#6b4526', new THREE.Matrix4().makeRotationX(0.9).setPosition(x, h, z))
      }
  },
  hay(b, r) {
    b.box(1, 0.02, 1, 0, 0, 0, '#c9b468')
    for (let i = 0; i < 60; i++) b.tuft(r, (r() - 0.5) * 0.96, (r() - 0.5) * 0.96, 0.03, '#b89d4e', '#e3cf86')
    hayBale(b, -0.22, -0.18)
    hayBale(b, 0.25, 0.2)
  },
  pasture(b, r) {
    b.box(1, 0.02, 1, 0, 0, 0, GRASS)
    b.at(0, 0.018, 0)
    for (let i = 0; i < 110; i++) b.tuft(r, (r() - 0.5) * 0.97, (r() - 0.5) * 0.97, 0.035 + r() * 0.03)
    const cow = r() < 0.5
    const herd = Math.floor(r() * 4)
    for (let i = 0; i < herd; i++) {
      b.at(-0.32 + i * 0.3 + (r() - 0.5) * 0.24, 0.018, (r() - 0.5) * 0.78, r() * 6.28)
      if (cow) {
        b.box(0.12, 0.055, 0.055, 0, 0.04, 0, '#f6efe2').box(0.045, 0.057, 0.057, -0.02, 0.04, 0, '#4d4039').box(0.045, 0.04, 0.035, 0.078, 0.07, 0, '#f6efe2').box(0.012, 0.018, 0.03, 0.1, 0.07, 0, '#d9a392')
        for (const x of [-0.045, 0.045]) for (const z of [-0.018, 0.018]) b.box(0.012, 0.045, 0.012, x, 0, z, '#4d4039')
      } else {
        b.leaves(r, 60, [0, 0.055, 0], [0.045, 0.034, 0.034], 0.013, '#d9cdb8', '#fffaf0').blob(0.036, 0, 0.054, 0, '#efe6d6', 0.85).blob(0.016, 0.048, 0.062, 0, '#4b4039')
        for (const x of [-0.02, 0.02]) for (const z of [-0.013, 0.013]) b.box(0.007, 0.03, 0.007, x, 0, z, '#4b4039')
      }
    }
  },
}

/** What stands in a farmyard: a barn with a silo, or a greenhouse. */
function farmyard(seed: number) {
  const r = rand(seed + 901)
  const b = new Builder()
  b.box(1, 0.02, 1, 0, 0, 0, '#c4ad84')
  b.at(0, 0.02, 0)
  if (seed % 3 === 2) {
    for (const x of [-0.24, 0.24]) {
      b.box(0.4, 0.17, 0.78, x, 0, -0.04, '#cfe0d6', '#e6efe4')
      const ridge = new THREE.Matrix4().makeRotationZ(Math.PI / 4)
      b.add(new THREE.BoxGeometry(0.283, 0.283, 0.78), '#dbe9df', ridge.setPosition(x, 0.14, -0.04))
      for (let i = 0; i < 6; i++) b.box(0.41, 0.17, 0.01, x, 0, -0.42 + i * 0.152, '#f7f4ea')
    }
    for (let i = 0; i < 5; i++) b.bush(r, -0.4 + i * 0.2, 0.43, 0.035, true)
    return b.build()
  }
  const red = pick(r, ['#a94a38', '#b4593f'])
  b.at(0.12, 0.02, -0.06, Math.PI / 2)
  b.box(0.66, 0.3, 0.52, 0, 0, 0, red)
  // A barn roof: steep, then shallow.
  for (const s of [-1, 1]) {
    b.add(new THREE.BoxGeometry(0.72, 0.022, 0.19), '#80786e', new THREE.Matrix4().makeRotationX(s * 1.0).setPosition(0, 0.375, s * 0.222))
    b.add(new THREE.BoxGeometry(0.72, 0.022, 0.2), '#8d857a', new THREE.Matrix4().makeRotationX(s * 0.42).setPosition(0, 0.49, s * 0.086))
  }
  b.box(0.64, 0.12, 0.42, 0, 0.3, 0, red).box(0.62, 0.09, 0.2, 0, 0.4, 0, red)
  for (const s of [-1, 1]) {
    b.box(0.014, 0.21, 0.22, s * 0.332, 0, 0, TRIM).box(0.018, 0.19, 0.2, s * 0.332, 0.005, 0, new THREE.Color(red).multiplyScalar(0.8))
    b.beam([s * 0.344, 0.01, -0.095], [s * 0.344, 0.19, 0.095], 0.012, TRIM).beam([s * 0.344, 0.19, -0.095], [s * 0.344, 0.01, 0.095], 0.012, TRIM)
    b.box(0.018, 0.07, 0.08, s * 0.332, 0.33, 0, GLOW)
  }
  b.at(0, 0.02, 0)
  if (seed % 3 === 0) b.cyl(0.1, 0.1, 0.62, -0.32, 0, -0.26, '#d5d3c8', 16).blob(0.1, -0.32, 0.62, -0.26, '#b9beb8', 0.6)
  hayBale(b, -0.34, 0.14)
  hayBale(b, -0.34, 0.28)
  // A little tractor.
  b.box(0.13, 0.05, 0.06, -0.12, 0.04, 0.4, '#5f8f5a').box(0.055, 0.06, 0.055, -0.155, 0.085, 0.4, '#5f8f5a').box(0.04, 0.035, 0.058, -0.155, 0.095, 0.4, GLASS[0])
  for (const [x, s] of [[-0.165, 0.042], [-0.07, 0.027]]) for (const z of [0.362, 0.438]) b.add(new THREE.CylinderGeometry(s, s, 0.02, 12), '#3a3733', new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(x, s, z))
  return b.build()
}

function field(name: string, seed: number) {
  const b = new Builder()
  CROPS[name](b, rand(seed + 31))
  const g = b.build()
  g.userData.fixed = true // rows line up with the neighbors instead of facing the road
  return g
}

export function ploughed() {
  const b = new Builder()
  soil(b)
  return b.build()
}

/** Building models, made once per variant and shared. */
export class ModelLibrary {
  private cache = new Map<string, THREE.BufferGeometry>()

  building(c: City, i: number, zone: Zone): THREE.BufferGeometry {
    const { x, y } = xy(c, i)
    return this.pick(c, x, y, i, touchesRoad(c, i), zone)
  }

  /** The model for any cell, on the map or past it. */
  pick(c: City, x: number, y: number, seed: number, onRoad: boolean, zone: Zone): THREE.BufferGeometry {
    const roll = rand(seed + 3)
    const v = (n: number) => Math.floor(roll() * n)
    const make: Record<Area, Record<Zone, () => [string, () => THREE.BufferGeometry]>> = {
      town: {
        resLow: () => { const k = v(14); return [`house${k}`, () => house(k)] },
        resHigh: () => { const k = v(5); return [`apartments${k}`, () => apartments(k)] },
        com: () => { const k = v(9); return [`shop${k}`, () => shop(k)] },
        ind: () => { const k = v(6); return [`factory${k}`, () => factory(k)] },
      },
      downtown: {
        resLow: () => { const k = v(7); return [`brownstone${k}`, () => brownstone(k)] },
        resHigh: () => { const k = v(6); return [`tower${k}`, () => apartments(k, 8 + (k % 4) * 2)] },
        com: () => {
          // The skyline rises toward the middle.
          const middle = Math.hypot((x - (c.w - 1) / 2) / c.w, (y - (c.h - 1) / 2) / c.h)
          const tall = roll() < 1.25 - middle * 2.4
          const k = v(8)
          return [`office${k}${tall}`, () => office(k, tall)]
        },
        ind: () => { const k = v(6); return [`factory${k}`, () => factory(k)] },
      },
      farmland: {
        resLow: () => { const k = v(6); return [`farmhouse${k}`, () => farmhouse(k)] },
        resHigh: () => { const k = v(4); return [`flats${k}`, () => apartments(k, 3)] },
        com: () => { const k = v(3); return [`farmshop${k}`, () => farmShop(k)] },
        ind: () => {
          if (onRoad && roll() < 0.17) { const k = v(6); return [`farmyard${k}`, () => farmyard(k)] }
          // Neighboring lots grow the same crop.
          const names = Object.keys(CROPS)
          const name = names[Math.floor(rand(Math.floor(x / 3) * 17 + Math.floor(y / 2) * 5 + 2)() * names.length)]
          const k = v(name === 'pasture' ? 9 : 3)
          return [`${name}${k}`, () => field(name, k)]
        },
      },
    }
    return this.get(...make[c.area][zone]())
  }

  get(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = this.cache.get(key)
    if (!g) this.cache.set(key, (g = make()))
    return g
  }

  dispose() {
    this.cache.forEach((g) => g.dispose())
    this.cache.clear()
  }
}
