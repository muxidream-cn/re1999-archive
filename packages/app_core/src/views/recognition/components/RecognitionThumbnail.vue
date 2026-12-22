<script setup lang="ts">
import { Loader } from "@lucide/vue"
import { computed, onBeforeUnmount, onMounted, ref } from "vue"

import { cn } from "@app/core/lib/utils"

import type { RecognitionItem } from "@app/core/hooks/useRecognition"

const props = defineProps<{
  item: RecognitionItem
  active: boolean
  /** 注册懒加载观察，进入可视区附近后回调显示图片 */
  register?: (el: HTMLElement, onVisible: () => void) => void
  /** 取消懒加载观察 */
  unregister?: (el: HTMLElement) => void
}>()

const emit = defineEmits<{
  select: [path: string]
  imageLoaded: []
}>()

const buttonRef = ref<HTMLButtonElement | null>(null)
const loaded = ref(false)

const statusText = {
  idle: "待识别",
  loading: "识别中…",
  done: "已完成",
  error: "识别失败",
} as const

const title = computed(() => `${props.item.relPath} · ${statusText[props.item.status]}`)

const handleVisible = () => {
  loaded.value = true
}

onMounted(() => {
  if (buttonRef.value) props.register?.(buttonRef.value, handleVisible)
})

onBeforeUnmount(() => {
  if (buttonRef.value) props.unregister?.(buttonRef.value)
})
</script>

<template>
  <button
    ref="buttonRef"
    type="button"
    :data-path="item.path"
    class="rec-thumb bg-muted relative h-[76px] min-w-8 shrink-0 cursor-pointer overflow-hidden rounded-[3px] border-2 transition-[border-color,opacity] duration-200 [contain:layout_paint]"
    :class="cn(active ? 'border-primary opacity-100' : 'border-transparent opacity-60 hover:opacity-90')"
    :title="title"
    :aria-label="`查看图片 ${item.relPath}`"
    :aria-pressed="active"
    @click="emit('select', item.path)"
  >
    <img
      v-if="loaded"
      :src="item.previewUrl"
      :alt="item.relPath"
      class="block h-full w-auto max-w-none object-contain"
      draggable="false"
      decoding="async"
      @load="emit('imageLoaded')"
    />
    <span v-else class="bg-muted/70 block h-full w-16" />
    <span v-if="item.status === 'loading'" class="bg-background/70 absolute inset-0 flex items-center justify-center">
      <Loader class="text-primary size-4 animate-spin" />
    </span>
    <span
      v-else
      class="border-background absolute right-1 bottom-1 size-2 rounded-full ring-1"
      :class="item.status === 'done' ? 'bg-primary' : item.status === 'error' ? 'bg-destructive' : 'bg-muted-foreground/70'"
    />
  </button>
</template>

<style scoped>
.rec-thumb {
  flex: 0 0 auto;
  width: auto;
  min-width: 16px;
  height: 76px;
  padding: 0;
  contain: layout paint;
  touch-action: pan-x;
}

.rec-thumb img {
  width: auto;
  height: 100%;
  max-width: none;
  object-fit: contain;
  -webkit-user-drag: none;
}
</style>
