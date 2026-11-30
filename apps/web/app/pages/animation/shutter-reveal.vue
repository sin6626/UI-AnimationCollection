<script setup lang='ts'>
const route = useRoute()
const { locale } = useI18n()

const { data } = await useAsyncData(`${route.path}-content`, () => {
  return queryLocalizedContentItem('animation', locale.value, route.path)
}, { watch: [locale] })

// 维护新增：切片数量可切换，演示可配置快门动画
const sliceCount = ref(5)
</script>

<template>
  <SinAniDemo
    :title="data?.title"
    :description="data?.description"
  >
    <div class="flex flex-col gap-4 w-full">
      <!-- 新增：切片数量控制器，展示 props 配置能力 -->
      <div class="flex items-center gap-3 justify-center">
        <span class="text-sm">切片数量</span>
        <UButton
          size="xs"
          variant="soft"
          @click="sliceCount = Math.max(2, sliceCount - 1)"
        >
          -
        </UButton>
        <span class="text-sm font-mono w-6 text-center">{{ sliceCount }}</span>
        <UButton
          size="xs"
          variant="soft"
          @click="sliceCount = Math.min(12, sliceCount + 1)"
        >
          +
        </UButton>
      </div>
      <SinAniShutterReveal
        :key="sliceCount"
        :slices="sliceCount"
        :duration="0.9"
        :stagger="0.06"
        :ease="'power2.inOut'"
      />
    </div>
  </SinAniDemo>
</template>
