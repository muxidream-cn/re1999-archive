<script setup lang="ts">
import { useRouter, useRoute } from "vue-router"

import { openUrl, setStatusBar } from "@app/core/adapters/utils"
import AppDownloadDialog from "@app/core/components/sidebar/components/AppDownloadDialog.vue"
import AppSidebar from "@app/core/components/sidebar/components/AppSideBar.vue"
import MobileSwipeNavigation from "@app/core/components/sidebar/components/MobileSwipeNavigation.vue"
import useDevice from "@app/core/hooks/useDevice"
import useSettings from "@app/core/hooks/useSettings"
import useSystem from "@app/core/hooks/useSystem"
import useTheme from "@app/core/hooks/useTheme"
import { openWebsite, PROJECT_GITHUB_URL } from "@app/core/utils/platform"
import {
  getNextQuickThemeMode,
  getQuickActionDefinition,
  getQuickActionIcon,
  getQuickThemeModeIcon,
  getQuickThemeModeLabel,
  isQuickActionRouteActive,
  isQuickActionVisible,
  parseQuickActions,
  type QuickActionItem,
} from "@app/core/utils/quickActions"
import { applyDarkClass } from "@app/core/utils/theme"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@shadcn/ui/breadcrumb"
import { Button } from "@shadcn/ui/button"
import { Separator } from "@shadcn/ui/separator"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@shadcn/ui/sidebar/index"

const { isWeb } = useDevice()
const route = useRoute()
const router = useRouter()
const settings = useSettings()

// 主题与背景图的真值来源：themeMode / backgroundImage 持久化在设置项中，isDark 含 auto 跟随系统
const { themeMode, backgroundImage, isDark: targetDark } = useTheme()
const { changeBG, restoreBG, removeBG } = useSystem()

/** 下载弹窗开关（由便捷按钮触发） */
const downloadDialogOpen = ref(false)

const pageRouteList = computed(() => {
  const list = route.matched
    // 1. 过滤掉没有配置 title 或明确设置了 hide: true 的路由
    .filter((record) => record.meta.title && !record.meta.hide)
    // 2. 映射为面包屑组件需要的数据格式
    .map((record) => ({
      label: String(record.meta.title),
      name: record.name ?? "", // 或者使用 record.fullPath
    }))

  // 父子路由使用同一标题时（/settings 与其默认子路由均为「设置」）只保留最后一级，避免出现「设置 > 设置」
  return list.filter((item, index) => item.label !== list[index + 1]?.label)
})

const jumpTo = (routeName: symbol | string) => {
  if (routeName) void router.push({ name: routeName })
  else console.log("无法跳转到指定路由", routeName)
}

/** 上次已应用的外观，避免仅背景设置变化就重复写 <html> 与调用原生状态栏 */
let lastDark: boolean | undefined

/**
 * 背景任务的兜底日志；具体错误提示由 changeBG 的 toast 负责
 * @param err 捕获到的异常
 */
const onBackgroundError = (err: unknown) => {
  console.warn("背景同步失败", err instanceof Error ? err.message : "未知错误")
}

/**
 * 统一的主题 / 背景编排点。
 * - 深浅色与背景图设置任一变化都会重跑，保证 auto 下系统翻转、设置页按钮操作即时生效
 * - 外观写入是同步的，避免首屏 FOUC；<html> 的 dark class 是 useSystem 判定浅色的真值来源，必须先写
 * - 已存 URL 的重复还原由 useSystem 的 appliedUrl 去重，不会重复预加载或重复请求随机接口
 * @param dark 解析后的目标深色
 * @param bg 持久化的背景图三态（null 从未设置 / "" 主动清除 / URL 已设置）
 */
const applyTheme = (dark: boolean, bg: string | null) => {
  if (dark !== lastDark) {
    lastDark = dark
    // <html> 的 dark class 是 useSystem 判定浅色的真值来源，必须先写
    applyDarkClass(dark)
    setStatusBar(!dark)
  }

  // 深色或用户主动清除过：保持无背景，但不清空 store（切回浅色仍要还原）
  if (dark || bg === "") {
    removeBG()
    return
  }
  // 已有背景图：直接还原，不再请求随机接口
  if (bg) {
    void restoreBG(bg).catch(onBackgroundError)
    return
  }
  // 从未设置：沿用原有随机壁纸流程，成功后由 changeBG 写回 store 并持久化
  void changeBG(true).catch(onBackgroundError)
}

watch([targetDark, backgroundImage], ([dark, bg]) => applyTheme(dark, bg), { immediate: true })

/** 当前生效的快捷按钮配置（全部移除即不显示） */
const quickActions = computed<QuickActionItem[]>(() => parseQuickActions(settings.getValue("general.quickActions")))

/**
 * 快捷按钮的悬停提示文案
 * @param item 快捷按钮配置项
 */
const quickActionTitle = (item: QuickActionItem) => {
  if (item.id === "theme") {
    const current = getQuickThemeModeLabel(themeMode.value)
    const next = getQuickThemeModeLabel(getNextQuickThemeMode(themeMode.value))
    return `当前${current}，点击切换为${next}`
  }
  if (item.id === "background") return targetDark.value ? "切换背景图（仅日间模式可用）" : "切换背景图"
  const def = getQuickActionDefinition(item.id)
  if (isQuickActionRouteActive(item.id, route.path)) return `${def?.label ?? item.id}（当前页面）`
  return def?.label ?? item.id
}

/**
 * 快捷按钮图标：日夜切换按当前主题模式展示对应图标
 * @param item 快捷按钮配置项
 */
const quickActionIcon = (item: QuickActionItem) => (item.id === "theme" ? getQuickThemeModeIcon(themeMode.value) : getQuickActionIcon(item))

/** 顶栏渲染的快捷按钮（过滤当前端不显示的动作；背景图夜间模式、当前页面对应的路由按钮置灰） */
const visibleQuickActions = computed(() =>
  quickActions.value
    .map((item) => {
      const def = getQuickActionDefinition(item.id)
      if (!def) return null
      if (!isQuickActionVisible(item.id, isWeb.value)) return null
      const routeActive = isQuickActionRouteActive(item.id, route.path)
      return {
        item,
        icon: quickActionIcon(item),
        title: quickActionTitle(item),
        disabled: (item.id === "background" && targetDark.value) || routeActive,
      }
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
)

/**
 * 执行快捷动作
 * @param item 快捷按钮配置项
 */
const runQuickAction = (item: QuickActionItem) => {
  switch (item.id) {
    case "download":
      if (isWeb.value) downloadDialogOpen.value = true
      return
    case "website":
      openWebsite()
      return
    case "github":
      void openUrl(PROJECT_GITHUB_URL).catch((error) => console.warn("打开项目地址失败:", error))
      return
    case "background":
      if (targetDark.value) return
      void changeBG(true).catch(onBackgroundError)
      return
    case "theme":
      themeMode.value = getNextQuickThemeMode(themeMode.value)
      return
    default: {
      const path = getQuickActionDefinition(item.id)?.routePath
      if (path && path !== route.path) void router.push(path)
    }
  }
}
</script>

<template>
  <SidebarProvider>
    <AppSidebar />
    <MobileSwipeNavigation />
    <SidebarInset>
      <header
        class="flex shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12"
        style="height: var(--header-height)"
        data-context-menu="page"
        data-context-actions="quick-actions reload"
      >
        <div class="flex w-full min-w-0 items-center gap-2 px-4">
          <SidebarTrigger class="-ml-1 shrink-0" />
          <Separator orientation="vertical" class="mr-2 data-[orientation=vertical]:h-4" />
          <Breadcrumb class="min-w-0">
            <BreadcrumbList>
              <template v-for="(page, index) in pageRouteList" :key="page.name">
                <BreadcrumbItem v-if="index === pageRouteList.length - 1" @click="jumpTo(page.name)">
                  <BreadcrumbPage>{{ page.label }}</BreadcrumbPage>
                </BreadcrumbItem>
                <template v-else>
                  <BreadcrumbItem class="hidden md:block">
                    <BreadcrumbLink href="#">{{ page.label }}</BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator class="hidden md:block" />
                </template>
              </template>
            </BreadcrumbList>
          </Breadcrumb>
          <div
            v-if="visibleQuickActions.length"
            class="ml-auto flex min-w-0 shrink [scrollbar-width:none] items-center gap-0.5 overflow-x-auto [&::-webkit-scrollbar]:hidden"
          >
            <template v-for="entry in visibleQuickActions" :key="entry.item.id">
              <Button
                variant="ghost"
                size="icon"
                class="shrink-0"
                :disabled="entry.disabled"
                :aria-label="entry.title"
                :title="entry.title"
                @click="runQuickAction(entry.item)"
              >
                <component :is="entry.icon" />
              </Button>
            </template>
          </div>
          <AppDownloadDialog v-model:open="downloadDialogOpen" />
        </div>
      </header>
      <div class="flex flex-col gap-4 pt-0 pr-1 pl-2 md:pr-3 md:pl-4" style="height: calc(100vh - var(--header-height) - var(--status-bar-height))">
        <RouterView v-slot="{ Component: RouteComponent }">
          <component
            :is="RouteComponent"
            v-motion-slide-visible-bottom
            class="flex-1"
            :class="{
              'page-container': false,
            }"
          />
        </RouterView>
        <!-- <div class="grid auto-rows-min gap-4 md:grid-cols-3">
          <div class="bg-muted/50 aspect-video rounded-xl" />
          <div class="bg-muted/50 aspect-video rounded-xl" />
          <div class="bg-muted/50 aspect-video rounded-xl" />
        </div>
        <div class="bg-muted/50 min-h-screen flex-1 rounded-xl md:min-h-min" /> -->
      </div>
    </SidebarInset>
  </SidebarProvider>
</template>
