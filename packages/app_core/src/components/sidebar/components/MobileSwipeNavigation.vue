<script setup lang="ts">
import { hasOpenMobileDrawer } from "@app/core/hooks/useMobileDrawerStack"
import { useSidebar } from "@shadcn/ui/sidebar/utils"

/** 单次手势触发的横向阈值（像素） */
const DISTANCE_THRESHOLD = 56
/** 快速滑动的最小速度（像素/毫秒），达到速度时允许距离略小 */
const VELOCITY_THRESHOLD = 0.35
/** 速度判定时仍需满足的最小位移，避免轻点被误判 */
const MIN_FAST_DISTANCE = 28
/** 动作触发后的锁定时间，避免动画或惯性连续触发第二层 */
const ACTION_LOCK_MS = 450
/** 判定横向/纵向前的移动死区 */
const MOVE_SLOP = 8

const sidebar = useSidebar()

let tracking = false
let decided = false
let startX = 0
let startY = 0
let startedAt = 0
let lockedUntil = 0
let activeTouchId: number | null = null

/** 当前是否有位于右抽屉之上的确认框、选择器或弹出层 */
const hasBlockingLayer = () => {
  const dialog = document.querySelector('[data-slot="dialog-content"][data-state="open"]')
  if (dialog) return true

  return Boolean(
    document.querySelector(
      '[data-slot="popover-content"][data-state="open"], [data-slot="select-content"][data-state="open"], [data-slot="dropdown-menu-content"][data-state="open"], [data-slot="context-menu-content"][data-state="open"]'
    )
  )
}

/**
 * 触摸起始区域是否由内部交互独占，不参与全局滑动
 * @param target 触摸起始元素
 */
const isExcludedTarget = (target: Element) => {
  if (target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""], [data-swipe-ignore], [role="slider"]')) {
    return true
  }

  // 从起点向上查找横向可滚动容器；纵向滚动容器不影响横向手势判定
  for (let element: Element | null = target; element && element !== document.body; element = element.parentElement) {
    const style = getComputedStyle(element)
    const overflowX = style.overflowX
    if ((overflowX === "auto" || overflowX === "scroll") && element.scrollWidth > element.clientWidth + 4) return true
  }

  return false
}

/**
 * 指定方向在当前界面状态下是否有对应动作；没有动作时不拦截浏览器默认行为
 * @param swipingRight 是否右滑
 */
const canHandleDirection = (swipingRight: boolean): boolean => {
  // 右抽屉的右滑由 Drawer 内置的拖拽手势负责，这里只处理侧边栏
  if (hasOpenMobileDrawer()) return false
  if (!sidebar.isMobile.value) return false
  if (sidebar.openMobile.value) return true
  return swipingRight
}

/**
 * 执行手势对应的动作；一次手势最多触发一个动作
 * @param deltaX 横向总位移，正值表示右滑
 */
const handleSwipe = (deltaX: number) => {
  const swipingRight = deltaX > 0
  if (!sidebar.isMobile.value) return

  if (sidebar.openMobile.value) {
    if (!swipingRight) sidebar.setOpenMobile(false)
    return
  }

  if (swipingRight) sidebar.setOpenMobile(true)
}

/**
 * 与当前手势对应的触点
 * @param list 当前手势事件携带的触点列表
 */
const findTouch = (list: TouchList) => {
  if (activeTouchId === null) return null
  for (const touch of list) {
    if (touch.identifier === activeTouchId) return touch
  }
  return null
}

/** 取消当前手势跟踪 */
const resetTracking = () => {
  tracking = false
  decided = false
  activeTouchId = null
}

const onTouchStart = (event: TouchEvent) => {
  if (performance.now() < lockedUntil || event.touches.length !== 1) return

  const touch = event.touches[0]
  const target = event.target instanceof Element ? event.target : null
  if (!touch || !target) return
  // 抽屉内不抢占触摸：右滑交给 Drawer 自身的拖拽关闭，避免同一次手势触发两次
  if (hasOpenMobileDrawer() || hasBlockingLayer() || isExcludedTarget(target)) return

  tracking = true
  decided = false
  activeTouchId = touch.identifier
  startX = touch.clientX
  startY = touch.clientY
  startedAt = performance.now()
}

const onTouchMove = (event: TouchEvent) => {
  if (!tracking || event.touches.length !== 1) {
    if (event.touches.length > 1) resetTracking()
    return
  }

  const touch = findTouch(event.touches)
  if (!touch) return

  const deltaX = touch.clientX - startX
  const deltaY = touch.clientY - startY

  if (!decided) {
    if (Math.abs(deltaX) < MOVE_SLOP && Math.abs(deltaY) < MOVE_SLOP) return
    // 纵向先达到判定条件就永久放弃本次手势，后续横向移动不再接管
    if (Math.abs(deltaY) >= Math.abs(deltaX)) {
      resetTracking()
      return
    }
    // 当前状态没有对应动作的方向（如普通页面左滑）不抢占浏览器默认行为
    if (!canHandleDirection(deltaX > 0)) {
      resetTracking()
      return
    }
    decided = true
  }

  // 已明确是横向手势：阻止浏览器把它当作横向滚动或历史导航
  if (event.cancelable) event.preventDefault()
}

const onTouchEnd = (event: TouchEvent) => {
  if (!tracking) return

  const touch = findTouch(event.changedTouches)
  if (!touch) return

  const deltaX = touch.clientX - startX
  const deltaY = touch.clientY - startY
  const elapsed = Math.max(performance.now() - startedAt, 1)
  const isHorizontal = Math.abs(deltaX) > Math.abs(deltaY) * 1.5
  const distancePassed = Math.abs(deltaX) >= DISTANCE_THRESHOLD
  const velocityPassed = Math.abs(deltaX) >= MIN_FAST_DISTANCE && Math.abs(deltaX) / elapsed >= VELOCITY_THRESHOLD

  resetTracking()

  if (!isHorizontal || (!distancePassed && !velocityPassed)) return
  if (hasBlockingLayer()) return

  lockedUntil = performance.now() + ACTION_LOCK_MS
  handleSwipe(deltaX)
}

const onTouchCancel = () => resetTracking()

onMounted(() => {
  window.addEventListener("touchstart", onTouchStart, { passive: true })
  window.addEventListener("touchmove", onTouchMove, { passive: false })
  window.addEventListener("touchend", onTouchEnd, { passive: true })
  window.addEventListener("touchcancel", onTouchCancel, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener("touchstart", onTouchStart)
  window.removeEventListener("touchmove", onTouchMove)
  window.removeEventListener("touchend", onTouchEnd)
  window.removeEventListener("touchcancel", onTouchCancel)
})
</script>

<template>
  <!-- 纯行为组件：全局只在 SidebarProvider 内挂载一次 -->
  <span hidden aria-hidden="true" />
</template>
