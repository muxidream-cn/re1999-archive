<script setup lang="ts">
import { ChevronLeft, ChevronRight } from "@lucide/vue"
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"

import { Button } from "@shadcn/ui/button"

import RecognitionThumbnail from "./RecognitionThumbnail.vue"

import type { RecognitionItem } from "@app/core/hooks/useRecognition"

/** 缩略图预加载边距：进入容器可视区左右各 240px 内才真正请求图片 */
const LAZY_MARGIN = "0px 240px"
/** 判定为拖动的最小位移（px），低于该值视为点击 */
const DRAG_THRESHOLD = 6

const props = defineProps<{
  items: RecognitionItem[]
  selectedPath: string | null
}>()

const emit = defineEmits<{
  select: [path: string]
}>()

const stripRef = ref<HTMLElement | null>(null)
const canScrollLeft = ref(false)
const canScrollRight = ref(false)

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

//#region 懒加载
const visibleCallbacks = new Map<Element, () => void>()
let observer: IntersectionObserver | null = null

const registerThumb = (el: HTMLElement, onVisible: () => void) => {
  visibleCallbacks.set(el, onVisible)
  observer?.observe(el)
}

const unregisterThumb = (el: HTMLElement) => {
  visibleCallbacks.delete(el)
  observer?.unobserve(el)
}

const setupObserver = () => {
  observer?.disconnect()
  observer = null
  const strip = stripRef.value
  if (!strip) return
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const callback = visibleCallbacks.get(entry.target)
        if (!callback) continue
        visibleCallbacks.delete(entry.target)
        observer?.unobserve(entry.target)
        callback()
      }
    },
    { root: strip, rootMargin: LAZY_MARGIN }
  )
  for (const el of visibleCallbacks.keys()) observer.observe(el)
}
//#endregion

//#region 滚动按钮与定位
let scrollRaf = 0

const updateScrollButtons = () => {
  const strip = stripRef.value
  if (!strip) {
    canScrollLeft.value = false
    canScrollRight.value = false
    return
  }
  if (strip.clientWidth === 0) return
  const max = strip.scrollWidth - strip.clientWidth
  const scrollable = max > 1
  canScrollLeft.value = scrollable && strip.scrollLeft > 1
  canScrollRight.value = scrollable && strip.scrollLeft < max - 1
}

const scheduleScrollButtons = () => {
  if (scrollRaf) return
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0
    updateScrollButtons()
  })
}

const findThumbElement = (path: string) => {
  const strip = stripRef.value
  if (!strip) return null
  return Array.from(strip.querySelectorAll<HTMLElement>("[data-path]")).find((node) => node.dataset.path === path) ?? null
}

const centerActive = (smooth = true) => {
  const strip = stripRef.value
  if (!strip || !props.selectedPath) return
  const active = findThumbElement(props.selectedPath)
  if (!active) return
  const stripRect = strip.getBoundingClientRect()
  const activeRect = active.getBoundingClientRect()
  const delta = activeRect.left - stripRect.left - (stripRect.width - activeRect.width) / 2
  if (Math.abs(delta) < 1) return
  strip.scrollTo({
    left: strip.scrollLeft + delta,
    behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto",
  })
  scheduleScrollButtons()
}

const scrollByDir = (direction: -1 | 1) => {
  const strip = stripRef.value
  if (!strip) return
  strip.scrollBy({
    left: direction * Math.max(strip.clientWidth * 0.8, 1),
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  })
}
//#endregion

//#region 鼠标拖动滚动
let dragPointerId: number | null = null
let dragOriginX = 0
let dragOriginScroll = 0
let mouseDragging = false
let dragged = false

const handlePointerDown = (event: PointerEvent) => {
  const strip = stripRef.value
  if (!strip) return
  dragged = false
  if (event.pointerType === "mouse" && event.button !== 0) return
  dragPointerId = event.pointerId
  dragOriginX = event.clientX
  dragOriginScroll = strip.scrollLeft
  mouseDragging = event.pointerType === "mouse"
}

const handlePointerMove = (event: PointerEvent) => {
  const strip = stripRef.value
  if (!strip || dragPointerId === null || event.pointerId !== dragPointerId) return

  if (!mouseDragging) {
    if (Math.abs(event.clientX - dragOriginX) > DRAG_THRESHOLD) dragged = true
    return
  }

  const delta = event.clientX - dragOriginX
  if (!dragged && Math.abs(delta) > DRAG_THRESHOLD) {
    dragged = true
    strip.classList.add("is-dragging")
    try {
      strip.setPointerCapture(event.pointerId)
    } catch {
      // 指针已失效时退化为不捕获
    }
  }
  if (!dragged) return

  event.preventDefault()
  strip.scrollLeft = dragOriginScroll - delta
}

const endDrag = () => {
  const strip = stripRef.value
  strip?.classList.remove("is-dragging")
  mouseDragging = false
  dragPointerId = null
  if (!dragged) return
  window.setTimeout(() => {
    dragged = false
  }, 0)
}

const handlePointerUp = (event: PointerEvent) => {
  if (dragPointerId !== null && !dragged && Math.abs(event.clientX - dragOriginX) > DRAG_THRESHOLD) {
    dragged = true
  }
  endDrag()
}

const handleClickCapture = (event: MouseEvent) => {
  // 拖动结束后的那次 click 不触发选中
  if (!dragged) return
  event.stopPropagation()
  event.preventDefault()
}
//#endregion

const handleImageLoaded = (path: string) => {
  scheduleScrollButtons()
  if (path === props.selectedPath) centerActive(false)
}

watch(
  () => props.items,
  () => {
    dragged = false
    endDrag()
    void nextTick(() => {
      setupObserver()
      updateScrollButtons()
      centerActive(false)
    })
  }
)

watch(
  () => props.selectedPath,
  () => {
    void nextTick(() => {
      centerActive(true)
      scheduleScrollButtons()
    })
  }
)

onMounted(() => {
  setupObserver()
  window.addEventListener("resize", scheduleScrollButtons)
  void nextTick(() => {
    updateScrollButtons()
    centerActive(false)
  })
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
  visibleCallbacks.clear()
  window.removeEventListener("resize", scheduleScrollButtons)
  if (scrollRaf) {
    cancelAnimationFrame(scrollRaf)
    scrollRaf = 0
  }
})
</script>

<template>
  <div v-show="items.length" class="rec-gallery" data-swipe-ignore>
    <Button
      variant="ghost"
      size="icon-sm"
      class="shrink-0 rounded-full"
      :disabled="!canScrollLeft"
      aria-label="向左滚动缩略图"
      @click="scrollByDir(-1)"
    >
      <ChevronLeft />
    </Button>
    <div
      ref="stripRef"
      class="rec-gallery-strip"
      @scroll.passive="scheduleScrollButtons"
      @pointerdown="handlePointerDown"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerUp"
      @pointercancel="endDrag"
      @click.capture="handleClickCapture"
      @dragstart.prevent
    >
      <RecognitionThumbnail
        v-for="item in items"
        :key="item.path"
        :item="item"
        :active="item.path === selectedPath"
        :register="registerThumb"
        :unregister="unregisterThumb"
        @select="emit('select', $event)"
        @image-loaded="handleImageLoaded(item.path)"
      />
    </div>
    <Button
      variant="ghost"
      size="icon-sm"
      class="shrink-0 rounded-full"
      :disabled="!canScrollRight"
      aria-label="向右滚动缩略图"
      @click="scrollByDir(1)"
    >
      <ChevronRight />
    </Button>
  </div>
</template>

<style scoped>
.rec-gallery {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
  /* 缩略图带按内容宽度布局，隔离其固有宽度避免撑大上层 flex/grid 容器 */
  contain: inline-size;
}

.rec-gallery-strip {
  position: relative;
  display: flex;
  flex: 0 1 auto;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  width: max-content;
  max-width: 100%;
  min-width: 0;
  min-height: 80px;
  margin: 0 auto;
  padding: 2px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  cursor: grab;
  touch-action: pan-x;
  user-select: none;
  -webkit-user-select: none;
}

.rec-gallery-strip::-webkit-scrollbar {
  display: none;
}

.rec-gallery-strip.is-dragging {
  cursor: grabbing;
}

.rec-gallery-strip.is-dragging :deep(.rec-thumb) {
  transition: none;
}
</style>
