// The storybook look: wind in the plants, land that melts away at its edges, and a lens with a soft tilt-shift blur and warm grade.
import * as THREE from 'three'
import { LOOSE } from './dust'

/** Makes instanced plants sway gently from the root. `sway` is how far the tip moves for its height. */
export function windy<M extends THREE.Material>(material: M, time: { value: number }, sway: number): M {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = time
    shader.uniforms.uSway = { value: sway }
    shader.vertexShader = 'uniform float uWind;\nuniform float uSway;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 root = instanceMatrix[3].xyz;
        float gust = sin(uWind * 0.7 + root.x * 0.8 + root.z * 0.6) + 0.3 * sin(uWind * 1.6 + root.x * 2.1);
        float bend = transformed.y * uSway;
        transformed.x += gust * bend;
        transformed.z += gust * bend * 0.6;
      #endif`,
    )
  }
  return material
}

/** The land's shape, for fading it out, and its light: how far night has fallen (0 to 1), and where the lamps shine. `gone` and `here`: see dust.ts. */
export interface Edge { gone: { value: number }; here: { value: number }; night: { value: number }; time: { value: number }; lamps: { value: THREE.Texture | null }; half: { value: THREE.Vector2 }; corner: { value: number }; haze: { value: THREE.Color } }

/**
 * Lets a material melt into the haze toward the edge of the land. How soft each pixel should be
 * goes in the alpha channel, where the lens picks it up and blurs it. `land` is there from the start; anything else waits its turn.
 */
export function melting<M extends THREE.Material>(material: M, edge: Edge, name: string, land = false): M {
  const inner = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    inner.call(material, shader, renderer)
    Object.assign(shader.uniforms, { uGone: edge.gone, uHere: edge.here, uHalf: edge.half, uCorner: edge.corner, uHaze: edge.haze, uNight: edge.night, uTime: edge.time, uLamps: edge.lamps })
    shader.vertexShader = 'varying vec3 vLand;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n  vLand = (inverse(viewMatrix) * mvPosition).xyz;',
    )
    shader.fragmentShader = 'varying vec3 vLand;\nuniform float uTime;\nuniform sampler2D uLamps;\nuniform vec2 uHalf;\nuniform float uCorner;\nuniform vec3 uHaze;\nuniform float uNight;\n' + LOOSE + '\n' + shader.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      `if ((uGone > 0.0 && loose(vLand) < uGone)${land ? '' : ' || absent(vLand)'}) discard;`,
    ).replace(
      // Lit windows and lamps are the only colors brighter than white; at night they shine.
      '#include <opaque_fragment>',
      `float lit;
      {
        // Sunlight drifts over the land in wide, soft patches.
        vec2 q = vLand.xz * 0.16 + vec2(uTime * 0.012, uTime * 0.007);
        float drift = sin(q.x * 1.7 + sin(q.y * 1.3)) * sin(q.y * 1.9 + sin(q.x * 1.1 + 2.0));
        outgoingLight *= 1.0 + drift * 0.13 * (1.0 - uNight);
        // Lamplight, looked up a little way out from the surface, so walls catch what falls in front of them.
        vec3 facing = inverseTransformDirection(normal, viewMatrix);
        vec2 at = vLand.xz + facing.xz * 0.3;
        // Lights come on from the middle of the place outward as night falls.
        float reach = length(vLand.xz / uHalf);
        lit = smoothstep(reach * 0.6, reach * 0.6 + 0.3, uNight);
        vec3 lamp = texture2D(uLamps, at / (uHalf * 2.0) + 0.5).rgb * lit * (1.0 - smoothstep(0.15, 0.6, uGone)) * smoothstep(0.1, 0.7, uHere);
        outgoingLight += diffuseColor.rgb * lamp / (1.0 + vLand.y * vLand.y * 4.0);
        // Lit windows and lamps are the only colors brighter than white. At night they shine, each street its own way.
        float awake = 0.5 + 0.5 * sin(vLand.x * 1.9 + 0.7) * sin(vLand.z * 1.7 + vLand.y * 1.3);
        vec3 tint = mix(vec3(1.0, 0.76, 0.58), vec3(1.0, 0.95, 0.82), awake) * (0.2 + awake);
        outgoingLight += vColor.rgb * tint * smoothstep(1.02, 1.4, vColor.r) * lit * 0.8;
      }
      #include <opaque_fragment>`,
    ).replace(
      '#include <fog_fragment>',
      `#include <fog_fragment>
      {
        // Night mist lies low and drifts, and glows where a lamp stands in it.
        vec2 m = vLand.xz * 0.22 + vec2(uTime * 0.02, -uTime * 0.013);
        float mist = 0.5 + 0.5 * sin(m.x + sin(m.y * 1.4 + 1.0) * 1.3) * sin(m.y * 1.2 + sin(m.x * 0.8) * 1.5);
        mist = (0.08 + 0.42 * mist) * exp(-max(vLand.y, 0.0) * 1.1) * uNight;
        vec3 glow = texture2D(uLamps, vLand.xz / (uHalf * 2.0) + 0.5).rgb * lit * (1.0 - smoothstep(0.15, 0.6, uGone)) * smoothstep(0.1, 0.7, uHere);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.052, 0.085, 0.112) + glow * 0.3, mist);
      }
      {
        vec2 d = abs(vLand.xz) - (uHalf - uCorner);
        float inside = uCorner - length(max(d, 0.0)) - min(max(d.x, d.y), 0.0);
        // A wandering edge, so the fade doesn't trace a neat rectangle.
        inside += sin(vLand.x * 0.5 + 1.0) * 0.5 + sin(vLand.z * 0.6) * 0.5 + sin((vLand.x + vLand.z) * 0.3) * 0.7;
        gl_FragColor.rgb = mix(uHaze, gl_FragColor.rgb, smoothstep(1.0, 12.0, inside));
        #ifdef OPAQUE
          gl_FragColor.a = smoothstep(0.0, 12.5, inside);
        #endif
      }`,
    )
  }
  // Materials patched by the same function would otherwise share one shader.
  material.customProgramCacheKey = () => name
  return material
}

const SCREEN = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }'
const GLOWS = 6 // each half the size of the one before, so the glow reaches far and stays smooth

/** Draws the scene to a texture, then to the screen through the lens. */
export class Lens {
  private target: THREE.WebGLRenderTarget
  private half = small()
  private quarter = small() // stands in for the scene where it is far out of focus
  private glows = Array.from({ length: GLOWS }, small)
  private quad = new THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>(new THREE.PlaneGeometry(2, 2))
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private material: THREE.ShaderMaterial
  /** Halves a picture. `uFrom` keeps only what is brighter than that. */
  private shrink = pass({ tFrom: { value: null }, uTexel: { value: new THREE.Vector2() }, uFrom: { value: 0 } }, `
    uniform sampler2D tFrom; uniform vec2 uTexel; uniform float uFrom; varying vec2 vUv;
    void main() {
      vec4 c = (texture2D(tFrom, vUv + uTexel) + texture2D(tFrom, vUv - uTexel)
        + texture2D(tFrom, vUv + uTexel * vec2(1.0, -1.0)) + texture2D(tFrom, vUv + uTexel * vec2(-1.0, 1.0))) * 0.25;
      c.rgb = min(c.rgb, vec3(6.0));
      float top = max(c.r, max(c.g, c.b));
      c.rgb *= uFrom > 0.0 ? smoothstep(uFrom * 0.7, uFrom * 1.8, top) : 1.0;
      gl_FragColor = c;
    }`)
  /** Doubles a picture with a soft tent, adding it to the one below. */
  private grow = pass({ tFrom: { value: null }, uTexel: { value: new THREE.Vector2() } }, `
    uniform sampler2D tFrom; uniform vec2 uTexel; varying vec2 vUv;
    void main() {
      vec3 c = vec3(0.0);
      for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
        c += texture2D(tFrom, vUv + uTexel * vec2(x, y)).rgb * float((2 - abs(x)) * (2 - abs(y)));
      gl_FragColor = vec4(c / 16.0, 1.0);
    }`, THREE.AdditiveBlending)

  constructor(private renderer: THREE.WebGLRenderer) {
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
    this.material = pass({
      tScene: { value: this.target.texture }, tSoft: { value: this.quarter.texture }, tGlow: { value: this.glows[0].texture },
      uSize: { value: new THREE.Vector2(1, 1) }, uMelt: { value: 1 }, uNight: { value: 0 },
    }, `
        varying vec2 vUv;
        uniform sampler2D tScene;
        uniform sampler2D tSoft;
        uniform sampler2D tGlow;
        uniform vec2 uSize;
        uniform float uMelt;
        uniform float uNight;
        void main() {
          vec3 sharp = texture2D(tScene, vUv).rgb;
          // In focus across the middle, softer toward the top and bottom.
          float away = smoothstep(0.22, 0.62, abs(vUv.y - 0.48));
          // Softer still where the land melts away. Looking around the pixel carries the blur
          // past the outlines of trees and roofs.
          float melt = 0.0;
          for (int i = 0; i < 8; i++) {
            float a = float(i) * 2.39996;
            vec2 dir = vec2(cos(a) * uSize.y / uSize.x, sin(a)) * sqrt((float(i) + 0.5) / 8.0);
            melt += 1.0 - clamp(texture2D(tScene, vUv + dir * 0.014 * uMelt).a, 0.0, 1.0);
          }
          float blur = away * away * 0.007 + melt / 8.0 * 0.013 * uMelt;
          vec3 near = sharp;
          vec3 far = texture2D(tSoft, vUv).rgb;
          float turn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 0.5;
          for (int i = 0; i < 22; i++) {
            float k = (float(i) + 0.5) / 22.0;
            float a = float(i) * 2.39996;
            vec2 dir = vec2(cos(a + turn) * uSize.y / uSize.x, sin(a + turn)) * sqrt(k);
            near += texture2D(tScene, vUv + dir * blur).rgb;
            // No random turn here: the picture is already smooth, and small lights stay clean discs.
            far += texture2D(tSoft, vUv + vec2(cos(a) * uSize.y / uSize.x, sin(a)) * sqrt(k) * blur).rgb;
          }
          vec3 color = mix(near, far, smoothstep(0.0015, 0.005, blur)) / 23.0;
          color += texture2D(tGlow, vUv).rgb * mix(0.075, 0.2, uNight);
          float light = dot(color, vec3(0.2126, 0.7152, 0.0722));
          color = mix(vec3(light), color, mix(1.14, 1.0, uNight));
          color = mix(color * vec3(0.95, 0.98, 1.1), color * vec3(1.05, 1.0, 0.92), smoothstep(0.03, 0.5, light));
          vec2 p = vUv - 0.5;
          color *= 1.0 - dot(p, p) * mix(0.38, 0.95, uNight);
          gl_FragColor = vec4(max(color, 0.0), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          // A grain too fine to see, so slow gradients don't show steps.
          gl_FragColor.rgb += (turn * 2.0 - 0.5) / 200.0;
        }`)
    this.quad.frustumCulled = false
  }

  resize(w: number, h: number) {
    const dpr = this.renderer.getPixelRatio()
    const size = (t: THREE.WebGLRenderTarget, by: number) => t.setSize(Math.max(1, Math.round((w * dpr) / by)), Math.max(1, Math.round((h * dpr) / by)))
    size(this.target, 1)
    size(this.half, 2)
    size(this.quarter, 4)
    this.glows.forEach((g, i) => size(g, 8 * 2 ** i))
    this.material.uniforms.uSize.value.set(w, h)
  }

  /** `range` is how far the camera stands back: the farther, the smaller the blur, so it keeps its size on the land. */
  render(scene: THREE.Scene, camera: THREE.Camera, range: number, night: number) {
    this.material.uniforms.uMelt.value = Math.min(1.2, 26 / range)
    this.material.uniforms.uNight.value = night
    this.renderer.setRenderTarget(this.target)
    this.renderer.render(scene, camera)
    this.copy(this.shrink, this.target, this.half)
    this.copy(this.shrink, this.half, this.quarter)
    this.shrink.uniforms.uFrom.value = 0.95
    this.copy(this.shrink, this.quarter, this.glows[0])
    this.shrink.uniforms.uFrom.value = 0
    for (let i = 1; i < GLOWS; i++) this.copy(this.shrink, this.glows[i - 1], this.glows[i])
    this.renderer.autoClear = false
    for (let i = GLOWS - 1; i > 0; i--) this.copy(this.grow, this.glows[i], this.glows[i - 1])
    this.renderer.autoClear = true
    this.quad.material = this.material
    this.renderer.setRenderTarget(null)
    this.renderer.render(this.quad, this.camera)
  }

  private copy(material: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) {
    material.uniforms.tFrom.value = from.texture
    material.uniforms.uTexel.value.set(1 / from.width, 1 / from.height)
    this.quad.material = material
    this.renderer.setRenderTarget(to)
    this.renderer.render(this.quad, this.camera)
  }

  dispose() {
    this.quad.geometry.dispose()
    for (const m of [this.material, this.shrink, this.grow]) m.dispose()
    for (const t of [this.target, this.half, this.quarter, ...this.glows]) t.dispose()
  }
}

function small() {
  return new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false })
}

function pass(uniforms: Record<string, THREE.IUniform>, fragmentShader: string, blending: THREE.Blending = THREE.NoBlending) {
  return new THREE.ShaderMaterial({ uniforms, vertexShader: SCREEN, fragmentShader, blending, depthTest: false, depthWrite: false })
}
