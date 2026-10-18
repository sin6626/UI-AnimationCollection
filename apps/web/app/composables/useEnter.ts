import { isNavigationFailure } from 'vue-router'

export function useLandingTransition() {
  return useState<{ phase: 'idle' | 'leaving' | 'loading' | 'entering', progress: number }>(
    'landing-transition', () => ({ phase: 'idle', progress: 0 })
  )
}

export function useEnter() {
  const localePath = useLocalePath()
  const router = useRouter()
  const nuxt = useNuxtApp()
  const transition = useLandingTransition()
  const pageRef = ref<HTMLElement | null>(null)

  async function enter(path: string) {
    if (transition.value.phase !== 'idle') return
    const to = localePath(path)
    const sourcePage = pageRef.value
    void preloadRouteComponents(to, router).catch(() => {})
    if (router.resolve(to).meta.layout !== false) {
      void import('~/layouts/default.vue').catch(() => {})
    }
    if (!sourcePage || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      transition.value.phase = 'leaving'
      try {
        await navigateTo(to)
      } finally {
        transition.value = { phase: 'idle', progress: 0 }
      }
      return
    }

    const target = router.resolve(to).fullPath
    const animations: Animation[] = []
    const cleanups: (() => void)[] = []
    let progressFrame = 0
    let temporaryGroup: HTMLElement | null = null
    const reset = () => {
      cancelAnimationFrame(progressFrame)
      animations.forEach(animation => animation.cancel())
      cleanups.forEach(cleanup => cleanup())
      temporaryGroup?.removeAttribute('data-enter-group')
      transition.value = { phase: 'idle', progress: 0 }
    }
    transition.value = { phase: 'leaving', progress: 0 }
    const interrupted = new Promise<never>((_resolve, reject) => {
      cleanups.push(nuxt.hook('app:error', reject))
      cleanups.push(router.afterEach((route, _from, failure) => {
        if (failure || route.fullPath !== target) reject(new Error('进入页面已取消'))
      }))
    })

    try {
      const started = performance.now()
      const advance = (now: number) => {
        const amount = Math.min(1, (now - started) / 1200)
        transition.value.progress = amount * amount * (3 - 2 * amount)
        if (amount < 1) progressFrame = requestAnimationFrame(advance)
      }
      progressFrame = requestAnimationFrame(advance)
      const outgoing = Array.from(sourcePage.querySelectorAll<HTMLElement>('[data-enter-group]'))
      for (const group of outgoing) {
        animations.push(group.animate([
          { opacity: 1, transform: 'translateY(0)', filter: 'blur(0px)' },
          { opacity: 0, transform: 'translateY(28px)', filter: 'blur(10px)' }
        ], { duration: 350, easing: 'ease-out', fill: 'forwards' }))
      }
      await Promise.race([Promise.all(animations.map(animation => animation.finished)), interrupted])
      transition.value.phase = 'loading'

      const rendered = new Promise<void>((resolve) => {
        cleanups.push(nuxt.hook('page:finish', () => {
          if (router.currentRoute.value.fullPath === target) resolve()
        }))
      })
      const navigation = Promise.resolve(navigateTo(to)).then((result) => {
        if (result === false || isNavigationFailure(result)) throw new Error('进入页面已取消')
      })
      await Promise.race([Promise.all([navigation, rendered]), interrupted])
      await nextTick()
      const content = document.querySelector<HTMLElement>('[data-enter-root]')
      if (!content) throw new Error('目标页面容器不存在')

      // page:finish may precede the asynchronous layout replacement on a cold visit.
      const ready = new Promise<HTMLElement[]>((resolve, reject) => {
        let readyFrame = 0
        const collect = () => {
          if (sourcePage.isConnected || router.currentRoute.value.fullPath !== target) return null
          const page = content.querySelector<HTMLElement>('main')
          if (!page?.isConnected || sourcePage.contains(page)) return null
          const groups = Array.from(content.querySelectorAll<HTMLElement>('[data-enter-group]'))
            .filter(group => group.isConnected && !sourcePage.contains(group))
          return { page, groups }
        }
        const check = () => {
          if (!collect()) return
          cancelAnimationFrame(readyFrame)
          readyFrame = requestAnimationFrame(() => {
            const incoming = collect()
            if (!incoming) return
            observer.disconnect()
            clearTimeout(timeout)
            if (incoming.groups.length === 0) {
              incoming.page.setAttribute('data-enter-group', '')
              temporaryGroup = incoming.page
              incoming.groups.push(incoming.page)
            }
            resolve(incoming.groups)
          })
        }
        const observer = new MutationObserver(check)
        observer.observe(content, { childList: true, subtree: true })
        const timeout = window.setTimeout(() => reject(new Error('目标页面挂载超时')), 10000)
        cleanups.push(() => {
          observer.disconnect()
          cancelAnimationFrame(readyFrame)
          clearTimeout(timeout)
        })
        check()
      })
      const incoming = await Promise.race([ready, interrupted])
      const reveal = incoming.map((group, index) => group.animate([
        { opacity: 0, transform: 'translateY(28px)', filter: 'blur(10px)' },
        { opacity: 1, transform: 'translateY(0)', filter: 'blur(0px)' }
      ], { duration: 1000, delay: index * 70, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'both' }))
      const backdrop = document.querySelector<HTMLElement>('[data-enter-backdrop]')
      if (backdrop) {
        reveal.push(backdrop.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 900, delay: 200, easing: 'ease-in-out', fill: 'both'
        }))
      }
      animations.push(...reveal)
      transition.value.phase = 'entering'
      await Promise.race([Promise.all(reveal.map(animation => animation.finished)), interrupted])
    } catch (error) {
      console.error('进入页面失败', error)
    } finally {
      reset()
    }
  }

  return { enter, pageRef }
}
