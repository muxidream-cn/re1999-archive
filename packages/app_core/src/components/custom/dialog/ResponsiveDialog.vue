<script setup lang="ts">
import { ArrowLeft } from "@lucide/vue"

import useDevice from "@app/core/hooks/useDevice"
import { registerMobileDrawer } from "@app/core/hooks/useMobileDrawerStack"
import { cn } from "@app/core/lib/utils"
import { Button } from "@shadcn/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@shadcn/ui/dialog"
import { Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@shadcn/ui/drawer"

const props = withDefaults(
  defineProps<{
    /** 抽屉顶部标题，同时作为桌面弹窗的读屏标题 */
    title: string
    /** 桌面默认头部和移动端读屏使用的说明 */
    description?: string
    /** 桌面 DialogContent 的额外样式（宽度、背景、阴影等） */
    dialogClass?: string
    /** 桌面底部操作区样式；移动端使用统一的固定底栏样式 */
    footerClass?: string
    /** 点击遮罩时不关闭 */
    persistent?: boolean
    /** 移动端关闭守卫 */
    beforeClose?: () => boolean | Promise<boolean>
    /** 仅有关闭操作的底部栏在移动端由左上角返回代替 */
    hideMobileFooter?: boolean
    /** 移动端滑入方向：right 右侧全屏（默认）；up 顶部半屏 */
    mobileDirection?: "right" | "up"
    /** 遮罩层是否对背后页面做背景模糊 */
    overlayBlur?: boolean
    /** 遮罩层额外样式（如 bg-transparent 实现透明遮罩） */
    overlayClass?: string
  }>(),
  {
    description: "",
    dialogClass: "",
    footerClass: "",
    persistent: false,
    beforeClose: undefined,
    hideMobileFooter: false,
    mobileDirection: "right",
    overlayBlur: true,
    overlayClass: "",
  }
)

const open = defineModel<boolean>("open", { default: false })
const { isMobile } = useDevice()

/**
 * Responsive Modal：小屏使用 Drawer，大屏使用 Dialog。
 * 通过同构组件映射复用同一份内容插槽，仅在头部、导航和滚动方式上按外壳区分。
 */
const Modal = computed(() =>
  isMobile.value
    ? {
        Root: Drawer,
        Content: DrawerContent,
        Header: DrawerHeader,
        Title: DrawerTitle,
        Description: DrawerDescription,
        Footer: DrawerFooter,
        rootProps: { swipeDirection: props.mobileDirection },
        contentClass:
          props.mobileDirection === "up"
            ? "bg-background gap-0 overflow-hidden p-0 data-[swipe-direction=up]:h-[50dvh] data-[swipe-direction=up]:max-h-[50dvh] data-[swipe-direction=up]:rounded-none data-[swipe-direction=up]:border-x-0 data-[swipe-direction=up]:border-t-0"
            : "bg-background gap-0 overflow-hidden p-0 data-[swipe-direction=right]:h-dvh data-[swipe-direction=right]:w-full data-[swipe-direction=right]:rounded-none data-[swipe-direction=right]:border-l-0 data-[swipe-direction=right]:sm:max-w-none",
        headerClass:
          "relative flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 flex-row items-center justify-center gap-0 border-b px-14 pt-[env(safe-area-inset-top)] md:gap-0 md:text-center",
        titleClass: "min-w-0 truncate text-center text-base font-semibold",
        descriptionClass: "sr-only",
        footerClass:
          "mt-auto flex shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t px-5 py-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]",
      }
    : {
        Root: Dialog,
        Content: DialogContent,
        Header: DialogHeader,
        Title: DialogTitle,
        Description: DialogDescription,
        Footer: DialogFooter,
        rootProps: {},
        contentClass: cn("bg-popover flex max-h-[88vh] w-full flex-col gap-0 overflow-hidden p-0", props.dialogClass),
        headerClass: "border-b p-4 text-left",
        titleClass: "",
        descriptionClass: "",
        footerClass: cn("shrink-0", props.footerClass),
      }
)

/** 防止返回按钮、Escape、遮罩和右滑同时触发多次关闭 */
let closing = false
/** 浮层栈登记注销函数 */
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
 * 统一关闭入口；Drawer 的返回、Esc、遮罩与内置右滑都会走到这里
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
 * 处理根组件的开关请求；关闭前先执行守卫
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
 * 只在 persistent 时拦截遮罩关闭
 * @param event Reka 的点击外部事件
 */
const handlePointerDownOutside = (event: Event) => {
  if (props.persistent) event.preventDefault()
}

/**
 * 登记或注销移动端抽屉，便于全局手势识别当前处于抽屉层级
 * @param visible 当前是否以移动端 Drawer 打开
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

watch([open, isMobile], () => syncRegistration(open.value && isMobile.value), { immediate: true })

onBeforeUnmount(() => {
  unregister?.()
  unregister = null
})

defineExpose({ requestClose })
</script>

<template>
  <component :is="Modal.Root" :open="open" v-bind="Modal.rootProps" @update:open="handleOpenChange">
    <component
      :is="Modal.Content"
      :data-mobile-drawer="isMobile ? '' : undefined"
      :class="Modal.contentClass"
      :overlay-blur="overlayBlur"
      :overlay-class="overlayClass"
      @pointer-down-outside="handlePointerDownOutside"
    >
      <!-- 移动端头部固定为左上返回 + 居中标题，不渲染调用方的桌面装饰头部 -->
      <component :is="Modal.Header" v-if="isMobile" :class="Modal.headerClass">
        <Button
          v-if="mobileDirection !== 'up'"
          variant="ghost"
          size="icon"
          class="absolute top-[calc(env(safe-area-inset-top)+0.375rem)] left-2"
          aria-label="返回"
          @click="requestClose"
        >
          <ArrowLeft />
        </Button>
        <component :is="Modal.Title" :class="Modal.titleClass">{{ title }}</component>
        <component :is="Modal.Description" :class="Modal.descriptionClass">{{ description || title }}</component>
      </component>

      <!-- 桌面端自定义头部：内容由调用方通过插槽提供，这里补齐读屏标题 -->
      <template v-else-if="$slots.header">
        <slot name="header" />
        <component :is="Modal.Title" class="sr-only">{{ title }}</component>
        <component :is="Modal.Description" class="sr-only">{{ description || title }}</component>
      </template>

      <component :is="Modal.Header" v-else :class="Modal.headerClass">
        <component :is="Modal.Title" :class="Modal.titleClass">{{ title }}</component>
        <component :is="Modal.Description" :class="Modal.descriptionClass">{{ description }}</component>
      </component>

      <slot />

      <component
        :is="Modal.Footer"
        v-if="$slots.footer && (!isMobile || !hideMobileFooter)"
        :class="Modal.footerClass"
        data-slot="responsive-modal-footer"
      >
        <slot name="footer" />
      </component>
    </component>
  </component>
</template>
