<script setup lang="ts">
/**
 * DissolveReveal —— 噪声溶解揭示动画
 *
 * 思路：
 * - 用 SVG 的 feTurbulence 生成分形噪声，作为遮罩的“颗粒分布图”；
 * - 用 feComponentTransfer 的线性 alpha 变换把噪声“二值化”，得到随机颗粒区域；
 * - 只补间 intercept 这一个数字，就能把阈值从高降到低：颗粒先零星出现，
 *   再逐渐连成整片，图片像从沙粒中凝聚成形一样显现出来；
 * - 重播时更换噪声种子，避免每次的颗粒图案一模一样。
 *
 * 相比直接给 <img> 做透明度渐变，这种做法的好处是过渡边缘天然是不规则的，
 * 更接近“溶解”而不是“淡入”。
 */
interface Props {
  /** 溶解过程时长（秒） */
  duration?: number
  /** GSAP 缓动曲线 */
  ease?: string
  /** 噪声密度：数值越大，颗粒越细 */
  frequency?: number
  /** 阈值陡峭程度：数值越大，颗粒边缘越硬 */
  contrast?: number
  /** 是否循环播放 */
  loop?: boolean
  /** 循环时两次播放之间的停顿（秒） */
  loopDelay?: number
  /** 被揭示的图片地址 */
  imageSrc?: string
}

const props = withDefaults(defineProps<Props>(), {
  duration: 2.2,
  ease: 'power2.inOut',
  // 低频噪声才能形成“块状侵蚀”，高频会退化成雪花噪点
  frequency: 0.016,
  contrast: 6,
  loop: false,
  loopDelay: 1.2,
  imageSrc: '/Sin.jpg'
})

// 每个实例使用独立的 filter / mask id，避免同页多实例互相覆盖
const uid = useId()
const filterId = `dissolve-filter-${uid}`
const maskId = `dissolve-mask-${uid}`

const rootRef = useTemplateRef<HTMLElement>('root')
const noiseRef = useTemplateRef<SVGFETurbulenceElement>('noise')
const funcRef = useTemplateRef<SVGFEFuncAElement>('func')

// 缓存的 gsap 实例（onMounted 时从 nuxtApp 取出）
let gsap: typeof import('gsap').default | undefined
let tween: gsap.core.Tween | undefined
let loopTimer: ReturnType<typeof setTimeout> | undefined
let waitTimer: ReturnType<typeof setTimeout> | undefined
let probe: HTMLImageElement | undefined
// 噪声随机种子：每次重播加一，让颗粒图案变化
let seed = 3

/**
 * 起始与终态截距：alpha = slope × noise + intercept。
 * noise 的 alpha 落在 0~1，取 intercept = -slope 时整块遮罩全黑（图片完全不可见），
 * 取 intercept = 1 时在任意 contrast 下所有像素的 alpha 都达到 1（图片完全显现，无半透明残留）。
 */
const startIntercept = computed(() => -props.contrast)
const END_INTERCEPT = 1
// 用普通对象承载进度，避免依赖 gsap 对 SVG 属性名的解析
const state = { progress: 0 }

/** 把 0~1 的进度换算成 intercept，写回 feFuncA。 */
function applyProgress() {
  const start = startIntercept.value
  const value = start + (END_INTERCEPT - start) * state.progress
  funcRef.value?.setAttribute('intercept', String(value))
}

// 图片是否已就绪：未加载完就播放，用户会先看到一整块空白再突然出现
const imageReady = ref(false)
// 已经请求过播放、但还在等图片
let playPending = false

/**
 * 播放入口：图片没加载完就先挂起，等 onload 再开始。
 * 加载失败或超时都照常播放，避免网络问题把动画卡死。
 */
function requestPlay() {
  if (imageReady.value) {
    play()
    return
  }
  playPending = true
  if (waitTimer) {
    clearTimeout(waitTimer)
    waitTimer = undefined
  }
  waitTimer = setTimeout(() => {
    playPending = false
    waitTimer = undefined
    play()
  }, 2500)
}

/** SVG 的 image 加载完成（或失败）时调用 */
function onImageSettled() {
  imageReady.value = true
  if (!playPending) return
  playPending = false
  if (waitTimer) {
    clearTimeout(waitTimer)
    waitTimer = undefined
  }
  play()
}

/** 播放一次：先重置为全遮，再把阈值推到底，最后把整图露出。 */
function play() {
  if (!gsap || !funcRef.value) return

  // 重播前换一个种子，颗粒分布随之改变
  seed += 1
  noiseRef.value?.setAttribute('seed', String(seed))

  tween?.kill()
  state.progress = 0
  applyProgress()

  tween = gsap.to(state, {
    progress: 1,
    duration: props.duration,
    ease: props.ease,
    onUpdate: applyProgress,
    onComplete: () => {
      // 循环模式下等待片刻再重播，让完整画面停留一会儿
      if (props.loop) {
        loopTimer = setTimeout(play, props.loopDelay * 1000)
      }
    }
  })
}

/** 手动重播 */
function replay() {
  if (loopTimer) {
    clearTimeout(loopTimer)
    loopTimer = undefined
  }
  requestPlay()
}

onMounted(() => {
  const root = rootRef.value
  if (!root) return

  // 用户偏好减少动效：直接把遮罩推到全显，跳过溶解过程
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    funcRef.value?.setAttribute('intercept', String(END_INTERCEPT))
    return
  }

  // gsap 由 app/plugins/gsap.client.ts 全局注册，这里直接取用
  const nuxtApp = useNuxtApp()
  gsap = nuxtApp.$gsap as typeof gsap

  // 首屏图片可能在 hydration 之前就加载完毕，load 事件已经错过；
  // 额外探测一次，命中缓存时能立刻开播，不必干等超时兜底。
  probe = new Image()
  probe.onload = onImageSettled
  probe.onerror = onImageSettled
  probe.src = props.imageSrc

  requestPlay()
})

onUnmounted(() => {
  if (loopTimer) clearTimeout(loopTimer)
  if (waitTimer) clearTimeout(waitTimer)
  if (probe) {
    probe.onload = null
    probe.onerror = null
    probe = undefined
  }
  tween?.kill()
})
</script>

<template>
  <section
    ref="root"
    class="m-auto flex flex-col gap-4 justify-center items-center py-10 px-6 bg-transparent rounded-3xl"
    aria-label="噪声溶解揭示动画"
  >
    <div class="flex justify-end w-full">
      <UIcon
        name="ic:round-loop"
        class="size-7 cursor-pointer"
        @click="replay"
      />
    </div>

    <div class="dissolve-stage relative aspect-[16/9] max-h-[62vh] w-full overflow-hidden rounded-xl bg-default">
      <!--
        遮罩与图片放在同一个 SVG 里：
        - filter 负责“把噪声变成颗粒”；
        - mask 用 alpha 通道决定每个像素是否可见；
        - 外层的 preserveAspectRatio=slice 让图片按容器比例裁切，和 object-cover 一致。
      -->
      <svg
        class="absolute inset-0 h-full w-full"
        viewBox="0 0 960 540"
        preserveAspectRatio="xMidYMid slice"
        role="img"
        aria-label="从噪声颗粒中逐渐显现的图像"
      >
        <defs>
          <filter
            :id="filterId"
            x="-10%"
            y="-10%"
            width="120%"
            height="120%"
            color-interpolation-filters="sRGB"
          >
            <!-- 分形噪声：baseFrequency 控制颗粒粗细 -->
            <feTurbulence
              ref="noise"
              type="fractalNoise"
              :baseFrequency="props.frequency"
              numOctaves="2"
              :seed="seed"
              result="noise"
            />
            <!-- 只保留噪声的 alpha 通道，RGB 置零，便于后面按 alpha 做阈值 -->
            <feColorMatrix
              in="noise"
              type="matrix"
              values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
              result="alpha"
            />
            <!-- 线性变换 alpha = slope × noise + intercept，由 intercept 驱动溶解进度 -->
            <feComponentTransfer
              in="alpha"
              result="cut"
            >
              <feFuncA
                ref="func"
                type="linear"
                :slope="props.contrast"
                :intercept="startIntercept"
              />
            </feComponentTransfer>
            <!-- 轻微模糊，柔化颗粒边缘，避免死硬的锯齿 -->
            <feGaussianBlur
              in="cut"
              stdDeviation="1.2"
            />
          </filter>

          <!-- 底层底影用的柔化滤镜：让未显现区域呈现“雾状轮廓”而不是白色空洞 -->
          <filter
            :id="`${filterId}-soft`"
            x="-20%"
            y="-20%"
            width="140%"
            height="140%"
          >
            <feGaussianBlur stdDeviation="16" />
          </filter>

          <!-- mask-type: alpha 表示“用 alpha 而不是亮度”来决定可见性 -->
          <mask
            :id="maskId"
            style="mask-type: alpha"
          >
            <rect
              width="960"
              height="540"
              fill="white"
              :filter="`url(#${filterId})`"
            />
          </mask>
        </defs>

        <!--
          底影层：同一张图的强模糊副本，略微放大避免边缘漏白。
          溶解时未显现的像素透出的是这层雾，而不是卡片的纯色底，
          因此观感是“从雾里逐渐凝聚”，而不是“白斑逐块剥落”。
        -->
        <image
          :href="props.imageSrc"
          width="960"
          height="540"
          preserveAspectRatio="xMidYMid slice"
          :filter="`url(#${filterId}-soft)`"
          opacity="0.75"
          transform="translate(-20 -12) scale(1.045)"
          @load="onImageSettled"
          @error="onImageSettled"
        />

        <!-- 清晰层：被噪声遮罩控制显现进度 -->
        <image
          :href="props.imageSrc"
          width="960"
          height="540"
          preserveAspectRatio="xMidYMid slice"
          :mask="`url(#${maskId})`"
          @load="onImageSettled"
          @error="onImageSettled"
        />
      </svg>
    </div>
  </section>
</template>
