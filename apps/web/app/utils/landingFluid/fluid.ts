import {
  WebGLRenderTarget,
  HalfFloatType,
  RGBAFormat,
  LinearFilter,
  Scene,
  Camera,
  Vector2,
  ShaderMaterial,
  Mesh,
  PlaneGeometry,
  Vector3,
  type WebGLRenderer,
  type Texture,
} from 'three'
const simulationVertex = `
uniform vec2 texelSize;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
void main() {
  vUv = uv;
  vL = vUv - vec2(texelSize.x, 0.0);
  vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y);
  vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`
const simulationHeader = `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
`
const simulationFragments = {
  splat: `${simulationHeader}
uniform sampler2D uTarget;
uniform float aspect;
uniform vec3 color;
uniform vec2 point;
uniform float radius;
void main() {
  vec2 p = vUv - point;
  p.x *= aspect;
  gl_FragColor = vec4(texture2D(uTarget, vUv).xyz + exp(-dot(p, p) / radius) * color, 1.0);
}`,
  advect: `${simulationHeader}
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 texelSize;
uniform float dt;
uniform float dissipation;
void main() {
  vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
  gl_FragColor = vec4(dissipation * texture2D(uSource, coord).xyz, 1.0);
}`,
  curl: `${simulationHeader}
uniform sampler2D uVelocity;
void main() {
  float L = texture2D(uVelocity, vL).y;
  float R = texture2D(uVelocity, vR).y;
  float T = texture2D(uVelocity, vT).x;
  float B = texture2D(uVelocity, vB).x;
  gl_FragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`,
  vorticity: `${simulationHeader}
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform float curl;
uniform float dt;
void main() {
  float L = texture2D(uCurl, vL).x;
  float R = texture2D(uCurl, vR).x;
  float T = texture2D(uCurl, vT).x;
  float B = texture2D(uCurl, vB).x;
  float C = texture2D(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;
  gl_FragColor = vec4(texture2D(uVelocity, vUv).xy + force * dt, 0.0, 1.0);
}`,
  divergence: `${simulationHeader}
uniform sampler2D uVelocity;
void main() {
  float L = texture2D(uVelocity, vL).x;
  float R = texture2D(uVelocity, vR).x;
  float T = texture2D(uVelocity, vT).y;
  float B = texture2D(uVelocity, vB).y;
  vec2 C = texture2D(uVelocity, vUv).xy;
  if (vL.x < 0.0) L = -C.x;
  if (vR.x > 1.0) R = -C.x;
  if (vT.y > 1.0) T = -C.y;
  if (vB.y < 0.0) B = -C.y;
  gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`,
  scale: `${simulationHeader}
uniform sampler2D uTexture;
uniform float value;
void main() {
  gl_FragColor = value * texture2D(uTexture, vUv);
}`,
  pressure: `${simulationHeader}
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
void main() {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  gl_FragColor = vec4((L + R + B + T - texture2D(uDivergence, vUv).x) * 0.25, 0.0, 0.0, 1.0);
}`,
  gradient: `${simulationHeader}
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
void main() {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  gl_FragColor = vec4(texture2D(uVelocity, vUv).xy - vec2(R - L, T - B), 0.0, 1.0);
}`,
}
const createTarget = (e: number, t: number) =>
  new WebGLRenderTarget(e, t, {
    type: HalfFloatType,
    format: RGBAFormat,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: false,
  })
class PingPongTarget {
  read: WebGLRenderTarget
  write: WebGLRenderTarget
  constructor(resolution: number, dyeResolution: number) {
    this.read = createTarget(resolution, dyeResolution)
    this.write = createTarget(resolution, dyeResolution)
  }
  swap() {
    [this.read, this.write] = [this.write, this.read]
  }
  dispose() {
    this.read.dispose()
    this.write.dispose()
  }
}
const pressureIterations = 20
export class FluidSimulation {
  velocity: PingPongTarget
  dye: PingPongTarget
  pressure: PingPongTarget
  divergence: WebGLRenderTarget
  curlTarget: WebGLRenderTarget
  scene = new Scene()
  camera = new Camera()
  quad: Mesh<PlaneGeometry, ShaderMaterial>
  materials: Record<keyof typeof simulationFragments, ShaderMaterial>
  simTexel: Vector2
  aspect = 1
  constructor(resolution: number, dyeResolution: number) {
    this.velocity = new PingPongTarget(resolution, resolution)
    this.pressure = new PingPongTarget(resolution, resolution)
    this.divergence = createTarget(resolution, resolution)
    this.curlTarget = createTarget(resolution, resolution)
    this.dye = new PingPongTarget(dyeResolution, dyeResolution)
    this.simTexel = new Vector2(1 / resolution, 1 / resolution)
    const material = (fragmentShader: string) => new ShaderMaterial({
      vertexShader: simulationVertex,
      fragmentShader,
      uniforms: { texelSize: { value: this.simTexel } },
      depthTest: false,
      depthWrite: false,
    })
    this.materials = {
      splat: material(simulationFragments.splat),
      advect: material(simulationFragments.advect),
      curl: material(simulationFragments.curl),
      vorticity: material(simulationFragments.vorticity),
      divergence: material(simulationFragments.divergence),
      scale: material(simulationFragments.scale),
      pressure: material(simulationFragments.pressure),
      gradient: material(simulationFragments.gradient),
    }
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.materials.scale)
    this.quad.frustumCulled = false
    this.scene.add(this.quad)
  }
  run(gl: WebGLRenderer, pass: keyof typeof simulationFragments, target: WebGLRenderTarget, uniforms: Record<string, number | Vector2 | Vector3 | Texture>) {
    const material = this.materials[pass]
    for (const [name, value] of Object.entries(uniforms))
      (material.uniforms[name] ??= {
        value,
      }).value = value
    this.quad.material = material
    const previousTarget = gl.getRenderTarget()
    try {
      gl.setRenderTarget(target)
      gl.render(this.scene, this.camera)
    } finally {
      gl.setRenderTarget(previousTarget)
    }
  }
  splat(gl: WebGLRenderer, x: number, y: number, dx: number, dy: number, color: Vector3, radius = 0.0025) {
    const uniforms = {
      aspect: this.aspect,
      point: new Vector2(x, y),
      radius,
    }
    this.run(gl, 'splat', this.velocity.write, {
      ...uniforms,
      uTarget: this.velocity.read.texture,
      color: new Vector3(dx, dy, 0),
    })
    this.velocity.swap()
    this.run(gl, 'splat', this.dye.write, {
      ...uniforms,
      uTarget: this.dye.read.texture,
      color,
      radius: radius * 1.6,
    })
    this.dye.swap()
  }
  step(gl: WebGLRenderer, dt: number, dissipation: number) {
    const previousTarget = gl.getRenderTarget()
    const velocity = this.velocity
    this.run(gl, 'curl', this.curlTarget, {
      uVelocity: velocity.read.texture,
    })
    this.run(gl, 'vorticity', velocity.write, {
      uVelocity: velocity.read.texture,
      uCurl: this.curlTarget.texture,
      curl: 18,
      dt,
    })
    velocity.swap()
    this.run(gl, 'divergence', this.divergence, {
      uVelocity: velocity.read.texture,
    })
    this.run(gl, 'scale', this.pressure.write, {
      uTexture: this.pressure.read.texture,
      value: 0.8,
    })
    this.pressure.swap()
    for (let t = 0; t < pressureIterations; t++) {
      this.run(gl, 'pressure', this.pressure.write, {
        uPressure: this.pressure.read.texture,
        uDivergence: this.divergence.texture,
      })
      this.pressure.swap()
    }
    this.run(gl, 'gradient', velocity.write, {
      uPressure: this.pressure.read.texture,
      uVelocity: velocity.read.texture,
    })
    velocity.swap()
    this.run(gl, 'advect', velocity.write, {
      uVelocity: velocity.read.texture,
      uSource: velocity.read.texture,
      dt,
      dissipation: 0.985 ** (dt * 60),
    })
    velocity.swap()
    this.run(gl, 'advect', this.dye.write, {
      uVelocity: velocity.read.texture,
      uSource: this.dye.read.texture,
      dt,
      dissipation: dissipation ** (dt * 60),
    })
    this.dye.swap()
    gl.setRenderTarget(previousTarget)
  }
  get dyeTexture() {
    return this.dye.read.texture
  }
  get velocityTexture() {
    return this.velocity.read.texture
  }
  dispose() {
    for (const e of [this.velocity, this.pressure, this.dye]) e.dispose()
    this.divergence.dispose()
    this.curlTarget.dispose()
    this.quad.geometry.dispose()
    Object.values(this.materials).forEach((e) => e.dispose())
  }
}
