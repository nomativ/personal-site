// The storybook look: wind in the plants, and a lens with a soft tilt-shift blur and warm grade.
import * as THREE from 'three'

/** Makes instanced plants sway, more toward their tips. */
export function windy<M extends THREE.Material>(material: M, time: { value: number }): M {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = time
    shader.vertexShader = 'uniform float uWind;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 root = instanceMatrix[3].xyz;
        float gust = sin(uWind * 1.3 + root.x * 0.8 + root.z * 0.6) + 0.5 * sin(uWind * 2.9 + root.x * 2.1);
        float bend = transformed.y * transformed.y * 0.35 + transformed.y * 0.06;
        transformed.x += gust * bend;
        transformed.z += gust * bend * 0.6;
      #endif`,
    )
  }
  return material
}

/** Draws the scene to a texture, then to the screen through the lens. */
export class Lens {
  drawn = { calls: 0, triangles: 0 }
  private target: THREE.WebGLRenderTarget
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private material: THREE.ShaderMaterial

  constructor(private renderer: THREE.WebGLRenderer) {
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
    this.material = new THREE.ShaderMaterial({
      uniforms: { tScene: { value: this.target.texture }, uSize: { value: new THREE.Vector2(1, 1) } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D tScene;
        uniform vec2 uSize;
        void main() {
          vec3 sharp = texture2D(tScene, vUv).rgb;
          // In focus across the middle, softer toward the top and bottom.
          float away = smoothstep(0.16, 0.6, abs(vUv.y - 0.46));
          float blur = away * away * 0.0105;
          vec3 soft = sharp;
          vec3 glow = vec3(0.0);
          float turn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 0.5;
          for (int i = 0; i < 22; i++) {
            float k = (float(i) + 0.5) / 22.0;
            float a = float(i) * 2.39996 + turn;
            vec2 dir = vec2(cos(a) * uSize.y / uSize.x, sin(a)) * sqrt(k);
            soft += texture2D(tScene, vUv + dir * blur).rgb;
            vec3 g = min(texture2D(tScene, vUv + dir * 0.022).rgb, vec3(4.0));
            glow += max(g - 0.85, 0.0);
          }
          vec3 color = soft / 23.0 + glow / 22.0 * 0.4;
          float light = dot(color, vec3(0.2126, 0.7152, 0.0722));
          color = mix(vec3(light), color, 1.14);
          color = mix(color * vec3(0.95, 0.98, 1.1), color * vec3(1.05, 1.0, 0.92), smoothstep(0.03, 0.5, light));
          vec2 p = vUv - 0.5;
          color *= 1.0 - dot(p, p) * 0.38;
          gl_FragColor = vec4(max(color, 0.0), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
    })
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material)
    screen.frustumCulled = false
    this.scene.add(screen)
  }

  resize(w: number, h: number) {
    const dpr = this.renderer.getPixelRatio()
    this.target.setSize(Math.round(w * dpr), Math.round(h * dpr))
    this.material.uniforms.uSize.value.set(w, h)
  }

  render(scene: THREE.Scene, camera: THREE.Camera) {
    this.renderer.setRenderTarget(this.target)
    this.renderer.render(scene, camera)
    const { calls, triangles } = this.renderer.info.render
    this.drawn = { calls, triangles }
    this.renderer.setRenderTarget(null)
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose()
    })
    this.material.dispose()
    this.target.dispose()
  }
}
