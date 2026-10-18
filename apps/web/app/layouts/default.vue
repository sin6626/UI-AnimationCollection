/**
 * 默认布局
 * - 顶部吸附导航 + 三栏页面内容 + 页脚的统一包裹
 * - UPage 负责左右侧栏,页面组件负责中间内容
 */

<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const { t } = useI18n()
const localePath = useLocalePath()
const navLinks = computed<NavigationMenuItem[]>(() => [{
  label: t('nav.home'),
  icon: 'i-lucide-home',
  to: localePath('/home')
}, {
  label: t('nav.ui'),
  icon: 'tabler:components',
  to: localePath('/ui')
}, {
  label: t('nav.animation'),
  icon: 'tdesign:animation-1',
  to: localePath('/animation')
}, {
  label: t('nav.laboratory'),
  icon: 'ri:ai',
  to: localePath('/AiLaboratory')
}])
</script>

<template>
  <div class="relative min-h-dvh">
    <PlumGrowthBackground class="plum-background" />

    <UContainer class="relative z-10 max-w-none! sm:border-x border-default pt-3 sm:pt-4">
      <AppHeader data-enter-group :links="navLinks" />

      <UMain>
        <UPage>
          <template #left>
            <UPageAside data-enter-group>
              <SidebarMusicPlayer />
            </UPageAside>
          </template>

          <!-- 页面组件保留自己的 UPage,用于组织当前页面内容 -->
          <div data-enter-group class="min-w-0">
            <slot />
          </div>

          <!-- 右侧栏: 时间仪表盘与作息时间流 -->
          <template #right>
            <UPageAside data-enter-group>
              <SidebarTimeDashboard />
            </UPageAside>
          </template>
        </UPage>
      </UMain>

      <AppFooter data-enter-group />
    </UContainer>
  </div>
</template>
