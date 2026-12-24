<script setup lang="ts">
import { ArrowLeft } from "@lucide/vue"

import { registerMobileDrawer } from "@app/core/hooks/useMobileDrawerStack"
import { Button } from "@shadcn/ui/button"
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@shadcn/ui/drawer"

const props = withDefaults(
  defineProps<{
    /** 当前层级的标题，顶部居中显示 */
    title: string
    /** 供读屏使用的补充说明；不显示在顶部栏，避免挤占标题 */
    description?: string
    /**
     * 关闭守卫。返回 false 表示暂不关闭（例如已弹出确认框），
     * 异步返回时也以最终结果为准；不提供时直接关闭。
     */
    beforeClose?: () => boolean | Promise<boolean>
    /** 默认由抽屉外包一层滚动区；内容自带固定头和底部操作区时传 false */
    scrollable?: boolean
    /** 滑入方向：right 右侧全屏抽屉（默认）；up 顶部半屏抽屉 */
    direction?: "right" | "up"
    /** 遮罩层是否对背后页面做背景模糊，默认开启 */
    overlayBlur?: boolean
    /** 遮罩层额外样式（如 bg-transparent 实现透明遮罩） */
    overlayClass?: string
  }>(),
  {
    description: "",
    beforeClose: undefined,
    scrollable: true,
    direction: "right",
    overlayBlur: true,
    overlayClass: "",
  }
)

const open = defineModel<boolean>("open", { default: false })

/** 防止返回按钮、Escape 与手势同时触发多次关闭 */
let closing = false
/** 栈登记注销函数 */
let unregister: (() => void) | null = null

/**
 * 守卫拒绝关闭时复位被右滑拖出的位移。
 * Reka Drawer 在滑动关闭时会先写入位移变量，受控组件若保持打开需要手动还原。
 */
const resetSwipedDrawer = () => {
  document.querySelectorAll<HTMLElement>("[data-mobile-drawer][data-swipe-dismissed]").forEach((element) => {
    element.removeAttribute("data-swipe-dismissed")
    element.style.removeProperty("--drawer-swipe-movement-x")
    element.style.removeProperty("--drawer-swipe-movement-y")
    element.style.removeProperty("--drawer-swipe-strength")
  })
}

/**
 * 统一关闭入口：返回按钮、Escape、右滑和主动关闭都走这里
 * @returns 是否真正执行了关闭（被守卫拒绝或已经关闭时返回 false）
 */
const requestClose = async (): Promise<boolean> => {
  if (closing || !open.value) return false
  closing = true
  try {
    if (props.beforeClose && !(await props.beforeClose())) {
      resetSwipedDrawer()
      return false
    }
    open.value = false
    return true
  } finally {
    closing = false
  }
}

/**
 * 处理抽屉根组件的开关请求；关闭请求先经过守卫，不允许绕过
 * @param value 目标开关状态
 */
const handleOpenChange = (value: boolean) => {
  if (value) {
    open.value = true
    return
  }
  void requestClose()
}

/**
 * 登记或注销当前抽屉，让全局手势只作用于最上层
 * @param visible 当前是否打开
 */
const syncRegistration = (visible: boolean) => {
  if (visible && !unregister) {
    unregister = registerMobileDrawer(() => requestClose())
    return
  }
  if (!visible && unregister) {
    unregister()
    unregister = null
  }
}

watch(open, syncRegistration, { immediate: true })
onBeforeUnmount(() => {
  unregister?.()
  unregister = null
})

defineExpose({ requestClose })
</script>

<template>
  <Drawer :open="open" :swipe-direction="direction" @update:open="handleOpenChange">
    <DrawerContent
      data-mobile-drawer
      class="bg-background gap-0 p-0"
      :overlay-blur="overlayBlur"
      :overlay-class="overlayClass"
      :class="
        direction === 'up'
          ? 'data-[swipe-direction=up]:h-[50dvh] data-[swipe-direction=up]:max-h-[50dvh] data-[swipe-direction=up]:rounded-none data-[swipe-direction=up]:border-x-0 data-[swipe-direction=up]:border-t-0'
          : 'rounded-none data-[swipe-direction=right]:h-dvh data-[swipe-direction=right]:w-full data-[swipe-direction=right]:rounded-none data-[swipe-direction=right]:border-l-0 data-[swipe-direction=right]:sm:max-w-none'
      "
    >
      <DrawerHeader
        class="relative flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 flex-row items-center justify-center gap-0 border-b px-14 pt-[env(safe-area-inset-top)] md:gap-0 md:text-center"
      >
        <Button
          v-if="direction !== 'up'"
          variant="ghost"
          size="icon"
          class="absolute top-[calc(env(safe-area-inset-top)+0.375rem)] left-2"
          aria-label="返回"
          @click="requestClose"
        >
          <ArrowLeft />
        </Button>
        <DrawerTitle class="min-w-0 truncate text-center text-base font-semibold">{{ title }}</DrawerTitle>
        <DrawerDescription class="sr-only">{{ description || title }}</DrawerDescription>
      </DrawerHeader>

      <div
        class="min-h-0 flex-1"
        :class="scrollable ? '[scrollbar-gutter:stable] overflow-y-auto overscroll-contain' : 'flex flex-col overflow-hidden'"
      >
        <slot />
      </div>

      <slot name="footer" />
    </DrawerContent>
  </Drawer>
</template>
