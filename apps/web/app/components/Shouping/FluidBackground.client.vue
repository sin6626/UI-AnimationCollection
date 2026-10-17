<script setup lang="ts">
import {
  Camera, Color, HalfFloatType, Mesh, NoToneMapping, PlaneGeometry, Scene,
  ShaderMaterial, SRGBColorSpace, Texture, Uniform, Vector2, Vector3, Vector4, WebGLRenderer
} from 'three'
import { BloomEffect, EffectComposer, EffectPass, RenderPass, VignetteEffect } from 'postprocessing'
import { FluidSimulation } from '~/utils/landingFluid/fluid'
import { displayFragment, displayVertex } from '~/utils/landingFluid/shaders'

const host = useTemplateRef<HTMLDivElement>('host')
const transition = useLandingTransition()
const state = ref<'loading' | 'ready' | 'fallback'>('loading')
let dispose = () => {}

onMounted(() => {
  const container = host.value
  if (!container) return
  let context: WebGL2RenderingContext | null = null
  let renderer: WebGLRenderer | null = null
  let composer: EffectComposer | null = null
  let simulation: FluidSimulation | null = null
  let material: ShaderMaterial | null = null
  let geometry: PlaneGeometry | null = null
  let frame = 0
  let failed = false
  const cleanups: (() => void)[] = []
  dispose = () => {
    cancelAnimationFrame(frame)
    cleanups.splice(0).forEach(cleanup => cleanup())
    composer?.dispose()
    simulation?.dispose()
    material?.dispose()
    geometry?.dispose()
    if (renderer && !renderer.getContext().isContextLost()) renderer.forceContextLoss()
    if (!renderer && context && !context.isContextLost()) context.getExtension('WEBGL_lose_context')?.loseContext()
    renderer?.dispose()
    renderer?.domElement.remove()
    composer = null
    simulation = null
    material = null
    geometry = null
    renderer = null
    context = null
  }
  const fallback = () => {
    if (failed) return
    failed = true
    state.value = 'fallback'
    dispose()
  }

  try {
    const canvas = document.createElement('canvas')
    context = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' })
    if (!context || !context.getExtension('EXT_color_buffer_float')) {
      fallback()
      return
    }
    const gl = new WebGLRenderer({ canvas, context, antialias: false, alpha: false })
    renderer = gl
    gl.outputColorSpace = SRGBColorSpace
    gl.toneMapping = NoToneMapping
    gl.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
    gl.debug.onShaderError = () => { throw new Error('流体背景着色器编译失败') }
    canvas.addEventListener('webglcontextlost', fallback, { once: true })
    cleanups.push(() => canvas.removeEventListener('webglcontextlost', fallback))
    container.append(canvas)

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const mobile = window.innerWidth < 768
    const fluid = new FluidSimulation(mobile ? 64 : 128, mobile ? 256 : 512)
    simulation = fluid
    gl.setRenderTarget(fluid.dye.read)
    if (context.checkFramebufferStatus(context.FRAMEBUFFER) !== context.FRAMEBUFFER_COMPLETE) {
      fallback()
      return
    }
    gl.setRenderTarget(null)

    const linear = (hex: string) => {
      const color = new Color(hex)
      return new Vector3(color.r, color.g, color.b)
    }
    const overview = { p0: linear('#1d1540'), p1: linear('#b4508a'), p2: linear('#8fd8ff') }
    const paper = { p0: linear('#1a1712'), p1: linear('#8a7f6c'), p2: linear('#f3eadb') }
    const uniforms = {
      uDye: new Uniform<Texture | null>(fluid.dyeTexture),
      uVelocity: new Uniform<Texture | null>(fluid.velocityTexture),
      uTime: new Uniform(0),
      uAspect: new Uniform(1),
      uFocus: new Uniform(new Vector2(0.6, 0.45)),
      uLight: new Uniform(new Vector2(0, 0.3)),
      uP0: new Uniform(overview.p0.clone()),
      uP1: new Uniform(overview.p1.clone()),
      uP2: new Uniform(overview.p2.clone()),
      uModes: new Uniform(new Vector4(1, 0, 0, 0)),
      uWarp: new Uniform(1.2),
      uSpeed: new Uniform(0.5),
      uScale: new Uniform(1.4),
      uDensity: new Uniform(0.75),
      uGrain: new Uniform(0.05),
      uSaturation: new Uniform(1),
      uStretch: new Uniform(1)
    }
    const scene = new Scene()
    const camera = new Camera()
    geometry = new PlaneGeometry(2, 2)
    material = new ShaderMaterial({
      vertexShader: displayVertex,
      fragmentShader: displayFragment,
      uniforms,
      depthTest: false,
      depthWrite: false
    })
    const quad = new Mesh(geometry, material)
    quad.frustumCulled = false
    scene.add(quad)
    const effects = new EffectComposer(gl, { multisampling: 0, frameBufferType: HalfFloatType })
    composer = effects
    effects.addPass(new RenderPass(scene, camera))
    effects.addPass(new EffectPass(camera,
      new BloomEffect({ mipmapBlur: true, intensity: 0.7, luminanceThreshold: 0.9, luminanceSmoothing: 0.25 }),
      new VignetteEffect({ offset: 0.2, darkness: 0.7 })
    ))

    const pointer = new Vector2()
    const previousPointer = new Vector2()
    const dye = new Vector3()
    let pointerReady = false
    let previousTime = 0
    let time = 0
    let previousProgress = 0
    const resetInput = () => {
      previousTime = 0
      pointerReady = false
      previousPointer.copy(pointer)
      previousProgress = transition.value.progress
    }
    const draw = (now: number) => {
      if (failed || document.hidden) return
      try {
        const delta = previousTime === 0 ? 0 : (now - previousTime) / 1000
        previousTime = now
        const dt = reduced.matches ? 0 : Math.min(delta, 1 / 30)
        if (!reduced.matches) time += Math.min(delta, 0.1)
        const amount = transition.value.progress
        const aspect = container.clientWidth / Math.max(1, container.clientHeight)
        fluid.aspect = aspect
        uniforms.uFocus.value.set(
          0.6 + ((window.innerWidth >= 768 ? 0.68 : 0.5) - 0.6) * amount,
          0.45 + ((window.innerWidth >= 768 ? 0.5 : 0.7) - 0.45) * amount
        )
        uniforms.uP0.value.lerpVectors(overview.p0, paper.p0, amount)
        uniforms.uP1.value.lerpVectors(overview.p1, paper.p1, amount)
        uniforms.uP2.value.lerpVectors(overview.p2, paper.p2, amount)
        uniforms.uWarp.value = 1.2 - 0.4 * amount
        uniforms.uSpeed.value = 0.5 - 0.25 * amount
        uniforms.uScale.value = 1.4 - 0.3 * amount
        uniforms.uDensity.value = 0.75 - 0.45 * amount
        uniforms.uGrain.value = 0.05 - 0.01 * amount
        if (!reduced.matches) {
          const dx = Math.max(-0.05, Math.min(0.05, (pointer.x - previousPointer.x) / 2))
          const dy = Math.max(-0.05, Math.min(0.05, (pointer.y - previousPointer.y) / 2))
          if (Math.abs(dx) + Math.abs(dy) > 5e-4) {
            fluid.splat(gl, (pointer.x + 1) / 2, (pointer.y + 1) / 2,
              dx * 6000 * aspect, dy * 6000, dye.copy(uniforms.uP1.value).multiplyScalar(0.12))
          }
          const progressDelta = amount - previousProgress
          if (Math.abs(progressDelta) > 0.001) {
            fluid.splat(gl, uniforms.uFocus.value.x, uniforms.uFocus.value.y - 0.2,
              0, Math.max(-1, Math.min(1, progressDelta * 8)) * 2500, dye.set(0, 0, 0), 0.02)
          }
          fluid.step(gl, dt, 0.97 - 0.05 * amount)
        }
        previousPointer.copy(pointer)
        previousProgress = amount
        uniforms.uDye.value = fluid.dyeTexture
        uniforms.uVelocity.value = fluid.velocityTexture
        uniforms.uTime.value = time
        uniforms.uAspect.value = aspect
        uniforms.uLight.value.set(pointer.x * 0.6, pointer.y * 0.6 + 0.3)
        gl.setRenderTarget(null)
        effects.render(dt)
        state.value = 'ready'
        if (!reduced.matches) frame = requestAnimationFrame(draw)
      } catch {
        fallback()
      }
    }
    const restart = () => {
      cancelAnimationFrame(frame)
      resetInput()
      if (!document.hidden && !failed) frame = requestAnimationFrame(draw)
    }
    const resize = () => {
      const width = container.clientWidth
      const height = container.clientHeight
      gl.setSize(width, height, false)
      effects.setSize(width, height)
      if (reduced.matches) restart()
    }
    const move = (event: PointerEvent) => {
      if (document.hidden || reduced.matches) return
      const rect = container.getBoundingClientRect()
      pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2)
      if (!pointerReady) previousPointer.copy(pointer)
      pointerReady = true
    }
    const parent = container.parentElement
    parent?.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', restart)
    reduced.addEventListener('change', restart)
    cleanups.push(() => {
      parent?.removeEventListener('pointermove', move)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', restart)
      reduced.removeEventListener('change', restart)
    })
    resize()
    restart()
  } catch {
    fallback()
  }
})

onBeforeUnmount(() => dispose())
</script>

<template>
  <div ref="host" class="landing-fluid" :data-state="state" aria-hidden="true" />
</template>

<style>
.landing-fluid {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background: #282a30;
}
.landing-fluid canvas { display: block; width: 100%; height: 100%; }
[data-enter-phase="entering"] .landing-fluid { animation: landing-fluid-out 1s ease both; }
@keyframes landing-fluid-out { from { opacity: 1; } to { opacity: 0; } }
</style>
