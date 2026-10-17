<script setup lang='ts'>
const { locale } = useI18n()
const route = useRoute()
const landingTransition = useLandingTransition()
const showFluid = computed(() => route.meta.landing === true || landingTransition.value.phase !== 'idle')

useHead(() => ({
  htmlAttrs: {
    lang: locale.value
  }
}))
</script>

<template>
  <UApp>
    <div class="site-scene" :class="{ 'landing-scene': route.meta.landing === true }" :data-enter-phase="landingTransition.phase">
      <ClientOnly>
        <LazyShoupingFluidBackground v-if="showFluid" />
      </ClientOnly>
      <div class="site-content" data-enter-root>
        <NuxtLayout>
          <NuxtPage />
        </NuxtLayout>
      </div>
    </div>
  </UApp>
</template>

<style>
.page-enter-active,
.page-leave-active {
  transition: all 0.4s;
}
.page-enter-from,
.page-leave-to {
  filter: grayscale(1);
}

.site-scene { position: relative; min-height: 100dvh; }
.landing-scene { background: #282a30; }
.site-content { position: relative; z-index: 1; }
[data-enter-phase="loading"] .site-content { visibility: hidden; }
[data-enter-phase="entering"] [data-enter-group] { opacity: 0; }
[data-enter-phase="leaving"] .site-content,
[data-enter-phase="loading"] .site-content,
[data-enter-phase="entering"] .site-content { pointer-events: none; }
[data-enter-phase="leaving"] .plum-background,
[data-enter-phase="loading"] .plum-background { opacity: 0; }
[data-enter-phase="entering"] .plum-background { animation: plum-reveal 1s ease both; }
@keyframes plum-reveal { from { opacity: 0; } to { opacity: 1; } }
</style>
