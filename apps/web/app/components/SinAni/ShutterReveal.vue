<script setup lang='ts'>
/**
 * ShutterReveal —— 可配置快门揭示动画
 *
 * 维护改进（相对原版）：
 * 1. 切片数量、动画时长、交错延迟、缓动曲线、飞入方向全部改为 props 可配置；
 * 2. 新增 reverseDirection 反转上下飞入方向；
 * 3. 新增循环播放（loop）选项， demo 页可不点按钮自动重复演示；
 * 4. 保留原版的 prefers-reduced-motion 降级与 gsap.context 卸载清理。
 */
interface Props {
  /** 切片数量，默认 5（与原版一致） */
  slices?: number
  /** 单个切片飞入时长（秒），默认 1 */
  duration?: number
  /** 切片之间的交错延迟（秒），默认 0（原版为同时飞入） */
  stagger?: number
  /** 最终完整图淡入时长（秒），默认 0.25 */
  finalDuration?: number
  /** GSAP 缓动曲线，默认 'circ.inOut' */
  ease?: string
  /** 是否反转上下飞入方向 */
  reverseDirection?: boolean
  /** 是否在结束后自动循环播放 */
  loop?: boolean
  /** 动画使用的图片地址 */
  imageSrc?: string
}

const props = withDefaults(defineProps<Props>(), {
  slices: 5,
  duration: 1,
  stagger: 0,
  finalDuration: 0.25,
  ease: 'circ.inOut',
  reverseDirection: false,
  loop: false,
  imageSrc: '/Sin.jpg'
})

// 快门动画的根元素引用
const shutterRef = useTemplateRef('shutter')

/**
 * 根据 props.slices 动态生成切片配置。
 * 每个切片按百分比均分宽度：第 i 片覆盖 [i*width, (i+1)*width]。
 * fromY 奇偶交替（可被 reverseDirection 反转），决定从上方还是下方飞入。
 */
const panels = computed(() => {
  const count = Math.max(1, Math.floor(props.slices))
  const width = 100 / count
  return Array.from({ length: count }, (_, index) => {
    const fromTop = index % 2 === 0
    const direction = props.reverseDirection ? !fromTop : fromTop
    return {
      index,
      // yPercent：100 表示从下方隐藏，-100 表示从上方隐藏
      fromY: direction ? 100 : -100,
      // clip-path inset：上 右 下 左，裁剪出当前竖条
      clip: `inset(0 ${100 - (index + 1) * width}% 0 ${index * width}%)`
    }
  })
})

// 存储 GSAP context 实例，用于组件卸载时清理
let ctx: { revert: () => void } | undefined
let t1: gsap.core.Timeline | undefined
// 循环播放定时器，卸载时需要清理
let loopTimer: ReturnType<typeof setTimeout> | undefined

onMounted(() => {
  const root = shutterRef.value
  if (!root) {
    return
  }
  // 用户偏好减少动效时，直接跳过动画
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return
  }

  // gsap / ScrollTrigger 由 app/plugins/gsap.client.ts 全局注册
  const { $gsap: gsap } = useNuxtApp()

  ctx = gsap.context(() => {
    const stage = root.querySelector('.shutter-stage')
    const slices = gsap.utils.toArray<HTMLElement>('.shutter-slice')
    const final = root.querySelector('.shutter-final')
    if (!stage || !final) return

    // 初始状态：切片透明且按方向偏移，最终图透明
    gsap.set(slices, {
      autoAlpha: 0,
      yPercent: index => panels.value[index]?.fromY ?? 0
    })
    gsap.set(final, { autoAlpha: 0 })

    // 构建时间线：切片飞入 → 最终图淡入
    t1 = gsap.timeline({
      defaults: { ease: props.ease },
      // 循环模式下由 onComplete 递归重启，避免 timeline repeat 与 revert 冲突
      onComplete: () => {
        if (props.loop) {
          loopTimer = setTimeout(() => t1?.restart(), 600)
        }
      }
    })
      .to(slices, {
        autoAlpha: 1,
        yPercent: 0,
        duration: props.duration,
        stagger: props.stagger
      })
      .to(final, { autoAlpha: 1, duration: props.finalDuration })
  }, root)
})

// 手动重播动画
const restartAni = () => {
  if (loopTimer) {
    clearTimeout(loopTimer)
    loopTimer = undefined
  }
  t1?.restart()
}

onUnmounted(() => {
  // 清理定时器与 GSAP 状态，防止内存泄漏
  if (loopTimer) clearTimeout(loopTimer)
  ctx?.revert()
})
</script>

<template>
  <section
    ref="shutter"
    class="m-auto flex flex-col gap-4 justify-center items-center py-10 px-6 bg-transparent rounded-3xl"
    aria-label="可配置的快门揭示动画"
  >
    <div class="flex justify-end w-full">
      <UIcon
        name="ic:round-loop"
        class="size-7 cursor-pointer"
        @click="restartAni"
      />
    </div>
    <div class="shutter-stage relative aspect-[16/9] max-h-[62vh] w-full overflow-hidden rounded-xl bg-default">
      <!-- 切片层：根据 slices 数量动态生成，用 clipPath 裁剪成竖条 -->
      <div
        class="absolute inset-0 z-2"
        aria-hidden="true"
      >
        <div
          v-for="panel in panels"
          :key="panel.index"
          class="shutter-slice absolute inset-0 overflow-hidden ring-1 ring-inset ring-white/15"
          :style="{ clipPath: panel.clip }"
        >
          <NuxtImg
            :src="props.imageSrc"
            alt=""
            format="webp"
            quality="82"
            width="960"
            height="540"
            loading="eager"
            class="h-full w-full object-cover object-center"
          />
        </div>
      </div>

      <!-- 最终完整图：切片归位后淡入覆盖，形成完整画面 -->
      <NuxtImg
        class="shutter-final absolute inset-0 z-3 h-full w-full object-cover object-center"
        :src="props.imageSrc"
        alt="合并后的最终视觉"
        format="webp"
        quality="82"
        width="960"
        height="540"
        loading="eager"
      />
    </div>
  </section>
</template>
