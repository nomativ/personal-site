// A place coming apart into dust that rises like smoke, with the next place already standing behind it.
// `gone` runs from 0 to 1 as the old one goes. `here` runs from 0 to 1 as the new one shows, spot by spot, just after.
import * as THREE from 'three'
import type { Edge } from './look'

const SPECKS = 170_000

/** `loose(p)` is how far `gone` must get before the surface at p lets go: 0 to 0.6. The rest is the dust's time in the air. */
export const LOOSE = `
  uniform float uGone;
  uniform float uHere;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float order(vec3 p, float down) {
    float patches = noise(p.xz * 0.28 + 7.0) * 0.65 + noise(p.xz * 1.1) * 0.35;
    vec3 grain = floor(p * 26.0);
    return 0.6 * (patches * 0.42 + down * 0.33 + hash(grain.xz + grain.y * 17.3) * 0.25);
  }
  // Roofs first, streets last.
  float loose(vec3 p) { return order(p, 1.0 - clamp(p.y / 2.2, 0.0, 1.0)); }
  // Never before the old surface in the same spot has gone. Up to 0.7.
  bool absent(vec3 p) { return uHere < 1.0 && order(p, 1.0) + min(p.y * 0.05, 0.1) > uHere; }`

/** Lets shadows come and go with whatever casts them. */
export function crumbling(edge: Edge): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial()
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGone = edge.gone
    shader.uniforms.uHere = edge.here
    shader.vertexShader = 'varying vec3 vLand;\n' + shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vLand = (inverse(viewMatrix) * mvPosition).xyz;')
    shader.fragmentShader = `varying vec3 vLand;\n${LOOSE}\n` + shader.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n  if (loose(vLand) < uGone || absent(vLand)) discard;')
  }
  return material
}

const areas = new WeakMap<THREE.BufferGeometry, Float32Array>()

/** Running total of a model's surface, triangle by triangle. Undersides don't count: nobody sees them. */
function surface(g: THREE.BufferGeometry): Float32Array {
  let sum = areas.get(g)
  if (sum) return sum
  const p = g.getAttribute('position').array
  const n = g.getAttribute('normal').array
  sum = new Float32Array(p.length / 9)
  let total = 0
  for (let t = 0; t < sum.length; t++) {
    const i = t * 9
    const [ax, ay, az, bx, by, bz] = [p[i + 3] - p[i], p[i + 4] - p[i + 1], p[i + 5] - p[i + 2], p[i + 6] - p[i], p[i + 7] - p[i + 1], p[i + 8] - p[i + 2]]
    if (n[i + 1] > -0.5) total += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2
    sum[t] = total
  }
  areas.set(g, sum)
  return sum
}

/** Specks spread evenly over everything these meshes show, each knowing where it belongs. */
export function dust(meshes: THREE.Mesh[], near: { x: number; z: number }, material: THREE.Material, small: boolean): THREE.Points {
  const things: { mesh: THREE.Mesh; m: THREE.Matrix4; k: number; size: number }[] = []
  let total = 0
  for (const mesh of meshes) {
    const sum = mesh.geometry.getAttribute('position') ? surface(mesh.geometry) : null
    if (!sum?.length) continue
    mesh.updateMatrixWorld()
    for (let k = 0; k < (mesh instanceof THREE.InstancedMesh ? mesh.count : 1); k++) {
      const m = mesh.matrixWorld.clone()
      if (mesh instanceof THREE.InstancedMesh) m.multiply(new THREE.Matrix4().fromArray(mesh.instanceMatrix.array, k * 16))
      const e = m.elements
      // Far out in the haze, a few will do.
      const far = Math.abs(e[12]) > near.x || Math.abs(e[14]) > near.z
      const size = sum[sum.length - 1] * (e[0] ** 2 + e[1] ** 2 + e[2] ** 2) * (far ? 0.4 : 1)
      total += size
      things.push({ mesh, m, k, size })
    }
  }
  const want = small ? SPECKS / 3 : SPECKS
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const v = new THREE.Vector3()
  const tint = new THREE.Color()
  for (const { mesh, m, k, size } of things) {
    const g = mesh.geometry
    const sum = surface(g)
    const [p, n, c] = ['position', 'normal', 'color'].map((name) => g.getAttribute(name).array)
    tint.set('#ffffff')
    if (mesh instanceof THREE.InstancedMesh && mesh.instanceColor) mesh.getColorAt(k, tint)
    for (let left = Math.floor((want * size) / total + Math.random()); left > 0; left--) {
      const at = Math.random() * sum[sum.length - 1]
      let lo = 0
      let hi = sum.length - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (sum[mid] < at) lo = mid + 1
        else hi = mid
      }
      const i = lo * 9
      const a = Math.sqrt(Math.random())
      const b = Math.random() * a
      const mix = (from: ArrayLike<number>, j: number) => from[i + j] * (1 - a) + from[i + 3 + j] * (a - b) + from[i + 6 + j] * b
      v.set(mix(p, 0), mix(p, 1), mix(p, 2)).applyMatrix4(m)
      pos.push(v.x, v.y, v.z)
      v.set(n[i], n[i + 1], n[i + 2]).transformDirection(m)
      nor.push(v.x, v.y, v.z)
      col.push(mix(c, 0) * tint.r, mix(c, 1) * tint.g, mix(c, 2) * tint.b)
    }
  }
  const g = new THREE.BufferGeometry()
  for (const [name, list] of Object.entries({ position: pos, normal: nor, color: col })) g.setAttribute(name, new THREE.Float32BufferAttribute(list, 3))
  const points = new THREE.Points(g, material)
  points.frustumCulled = false
  return points
}

/** `height` is the picture's height in pixels. */
export function dustMaterial(edge: Edge, sun: THREE.DirectionalLight, sky: THREE.HemisphereLight, height: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uGone: edge.gone, uHere: edge.here, uNight: edge.night, uLamps: edge.lamps, uHalf: edge.half, uCorner: edge.corner, uHaze: edge.haze, uHeight: height,
      uSunAt: { value: sun.position }, uSun: { value: sun }, uSky: { value: sky },
    },
    transparent: true,
    depthWrite: false,
    // The sharpness kept in alpha belongs to the land behind.
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `${LOOSE}
      struct Sun { vec3 color; float intensity; };
      struct Sky { vec3 color; vec3 groundColor; float intensity; };
      attribute vec3 color;
      uniform vec3 uSunAt; uniform Sun uSun; uniform Sky uSky;
      uniform sampler2D uLamps; uniform vec2 uHalf; uniform float uCorner; uniform vec3 uHaze; uniform float uNight; uniform float uHeight;
      varying vec4 vColor; varying float vSoft;
      float swirl(vec2 p) { return noise(p * 0.42) + noise(p * 1.1 + 5.0) * 0.3; }
      /** Smoke: always rising, turning in eddies its neighbors share. */
      vec3 wind(vec3 p) {
        vec2 a = vec2(p.x + p.z * 0.4, p.y), b = vec2(p.z - p.x * 0.4 + 40.0, p.y);
        float here = swirl(a), there = swirl(b);
        return vec3(
          (swirl(a + vec2(0.0, 0.1)) - here) * 12.0 + 0.12,
          1.0 - (swirl(a + vec2(0.1, 0.0)) - here) * 9.0,
          (swirl(b + vec2(0.0, 0.1)) - there) * 12.0);
      }
      void main() {
        float k = (uGone - loose(position)) / 0.4;
        if (k <= 0.0 || k >= 1.0 || absent(position)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
        float own = hash(position.xz * 31.0 + position.y);
        bool puff = hash(position.zx * 57.0 + position.y) < 0.06;
        float grown = smoothstep(0.0, 0.5, k);
        vec3 p = position;
        float far = k * k * (1.7 - 0.7 * k) * (0.5 + 0.8 * own) * 5.0;
        for (int i = 0; i < 6; i++) p += wind(p) * far / 6.0;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = mix(0.075, puff ? 0.5 + 0.4 * own : 0.028 + 0.03 * own, grown) * uHeight * 0.5 * projectionMatrix[1][1] / -mv.z;

        // The same light the walls had.
        vec3 light = uSun.color * uSun.intensity * mix(max(dot(normal, normalize(uSunAt)), 0.0), 0.5, grown)
          + mix(uSky.groundColor, uSky.color, normal.y * 0.5 + 0.5) * uSky.intensity;
        vec3 c = color * light / 3.14159;
        vec3 lamp = texture2D(uLamps, position.xz / (uHalf * 2.0) + 0.5).rgb * uNight;
        c += color * lamp * (1.0 - 0.5 * k);
        c += color * smoothstep(1.02, 1.4, color.r) * uNight * 0.8; // lit windows leave as embers
        c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))) * 1.25, 0.4 * grown);
        vec2 d = abs(position.xz) - (uHalf - uCorner);
        float inside = uCorner - length(max(d, 0.0)) - min(max(d.x, d.y), 0.0);
        float edge = smoothstep(1.0, 12.0, inside);
        vColor = vec4(mix(uHaze, c, edge), (1.0 - smoothstep(0.45, 1.0, k)) * mix(1.0, puff ? 0.16 : 0.7, grown) * edge);
        vSoft = puff ? grown : 0.0;
      }`,
    fragmentShader: `
      varying vec4 vColor; varying float vSoft;
      void main() {
        float far = length(gl_PointCoord - 0.5) * 2.0;
        float puff = max(0.0, 1.0 - far * far);
        gl_FragColor = vec4(vColor.rgb, vColor.a * mix(1.0 - smoothstep(0.7, 1.0, far), puff * puff, vSoft));
      }`,
  })
}
