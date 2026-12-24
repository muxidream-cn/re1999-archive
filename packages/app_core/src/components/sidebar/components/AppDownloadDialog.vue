<script setup lang="ts">
import { AppWindow, CircleAlert, Clock, Download, FileArchive, Smartphone, Sparkles } from "@lucide/vue"
import dayjs from "dayjs"

import { openUrl } from "@app/core/adapters/utils"
import { formatAppArch } from "@app/core/apis/app/arch"
import useDevice from "@app/core/hooks/useDevice"
import useSystem from "@app/core/hooks/useSystem"
import { formatByte } from "@app/core/utils/download"
import { Badge } from "@shadcn/ui/badge"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@shadcn/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@shadcn/ui/tabs"

import type { AppLatestVersion } from "@app/core/apis/app/type"

const { isWeb, isDesktop, isMobile } = useDevice()
const { getLatestVersion } = useSystem()

const open = defineModel<boolean>("open", { default: false })
/** 弹窗容器样式：移动端全屏展示，桌面端居中弹窗 */
const contentClass = computed(() =>
  isMobile.value
    ? "top-0 left-0 flex h-dvh max-h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 p-0 sm:max-w-none"
    : "flex flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
)

/** 是否正在获取最新版本列表 */
const loading = ref(false)
const versionList = ref<AppLatestVersion[]>([])

/** 当前选中的平台标签页：桌面端默认 Windows，其余默认 Android */
const activePlatform = ref(isDesktop.value ? "windows" : "android")

/** 按平台聚合的版本信息，同一平台的多个架构分别展示，避免出现重复页签 */
const platformVersions = computed(() => {
  const grouped = new Map<string, AppLatestVersion[]>()
  for (const item of versionList.value) {
    const list = grouped.get(item.platform)
    if (list) list.push(item)
    else grouped.set(item.platform, [item])
  }
  return [...grouped].map(([platform, items]) => ({ platform, items }))
})

/**
 * 平台展示文案
 * @param platform 接口返回的平台标识
 */
const platformLabel = (platform: string) => {
  switch (platform) {
    case "windows":
      return "Windows"
    case "android":
      return "Android"
    default:
      return platform
  }
}

/**
 * 平台图标
 * @param platform 接口返回的平台标识
 */
const platformIcon = (platform: string) => (platform === "android" ? Smartphone : AppWindow)

/**
 * 发布时间的可读展示
 * @param time 接口返回的发布时间
 */
const formatPublishTime = (time: string) => dayjs(time).format("YYYY-MM-DD HH:mm")

/**
 * 在浏览器中打开安装包地址（当前按钮禁用，仅保留原有行为）
 * @param url 安装包下载地址
 */
const openDownload = (url: string) => {
  void openUrl(url).catch((error) => console.warn("打开下载地址失败:", error))
}

onMounted(async () => {
  if (!isWeb.value) return
  loading.value = true
  try {
    versionList.value = await getLatestVersion()
  } catch (error) {
    console.warn("获取最新版本信息失败:", error)
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent :class="contentClass" show-close-button>
      <DialogHeader
        class="border-border/60 from-primary/12 via-card to-card relative shrink-0 gap-0 border-b bg-gradient-to-br px-5 py-4 text-left"
        :class="isMobile ? 'pt-[calc(env(safe-area-inset-top)+1rem)]' : ''"
      >
        <div class="flex items-start gap-3">
          <span class="bg-primary/12 text-primary ring-primary/20 flex size-10 shrink-0 items-center justify-center rounded-xl ring-1">
            <Download class="size-5" />
          </span>
          <div class="min-w-0 flex-1 pr-6">
            <DialogTitle class="text-sm font-semibold tracking-tight">下载客户端</DialogTitle>
            <DialogDescription class="text-muted-foreground mt-1 text-xs leading-relaxed">
              选择平台查看最新发布的版本信息，安装包暂未开放分发。
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        <Tabs v-model="activePlatform" class="gap-4">
          <TabsList class="grid w-full grid-cols-2">
            <TabsTrigger value="windows">
              <AppWindow class="size-3.5" />
              Windows
            </TabsTrigger>
            <TabsTrigger value="android">
              <Smartphone class="size-3.5" />
              Android
            </TabsTrigger>
          </TabsList>

          <!-- 加载中 -->
          <div v-if="loading" class="text-muted-foreground flex items-center justify-center gap-2 py-10 text-xs">
            <Clock class="size-3.5 animate-pulse" />
            正在获取最新版本信息…
          </div>

          <template v-else>
            <TabsContent v-for="group in platformVersions" :key="group.platform" :value="group.platform" class="mt-0">
              <div class="flex flex-col gap-3">
                <div
                  v-for="item in group.items"
                  :key="`${item.platform}_${item.architecture}`"
                  class="border-border/70 bg-muted/20 flex flex-col gap-3 rounded-xl border p-4"
                >
                  <!-- 版本卡片头部 -->
                  <div class="flex items-start gap-3">
                    <span
                      class="bg-background text-muted-foreground border-border/70 flex size-9 shrink-0 items-center justify-center rounded-lg border"
                    >
                      <component :is="platformIcon(group.platform)" class="size-4" />
                    </span>
                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="text-sm font-semibold">{{ platformLabel(group.platform) }}</span>
                        <Badge variant="secondary" class="h-5 px-1.5 font-mono text-[10px]">
                          {{ formatAppArch(item.architecture) }}
                        </Badge>
                        <Badge variant="outline" class="text-primary border-primary/25 bg-primary/5 h-5 px-1.5 font-mono text-[10px]">
                          v{{ item.version }}
                        </Badge>
                      </div>
                      <p class="text-muted-foreground mt-1 truncate font-mono text-[11px]" :title="item.file_name">
                        {{ item.file_name }}
                      </p>
                    </div>
                  </div>

                  <!-- 版本元信息 -->
                  <div class="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                    <div class="bg-background/70 border-border/60 flex items-center gap-2 rounded-lg border px-2.5 py-2">
                      <Clock class="text-muted-foreground size-3.5 shrink-0" />
                      <div class="min-w-0">
                        <p class="text-muted-foreground text-[10px]">发布时间</p>
                        <p class="truncate font-mono text-[11px]">{{ formatPublishTime(item.publish_time) }}</p>
                      </div>
                    </div>
                    <div class="bg-background/70 border-border/60 flex items-center gap-2 rounded-lg border px-2.5 py-2">
                      <FileArchive class="text-muted-foreground size-3.5 shrink-0" />
                      <div class="min-w-0">
                        <p class="text-muted-foreground text-[10px]">文件大小</p>
                        <p class="truncate font-mono text-[11px]">{{ formatByte(Number(item.file_size), "MB") }}</p>
                      </div>
                    </div>
                  </div>

                  <!-- 暂未分发提示 -->
                  <div
                    class="flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-600 dark:text-amber-300"
                  >
                    <CircleAlert class="mt-0.5 size-3.5 shrink-0" />
                    <span>APP 暂未备案，暂不提供分发。</span>
                  </div>

                  <Button variant="outline" class="w-full" disabled @click="openDownload(item.download_url)">
                    <Download class="size-3.5" />
                    下载安装包
                  </Button>
                </div>

                <div
                  v-if="!group.items.length"
                  class="border-border/60 text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed py-10 text-xs"
                >
                  <Sparkles class="size-4" />
                  暂无该平台的版本信息
                </div>
              </div>
            </TabsContent>

            <div
              v-if="!platformVersions.length"
              class="border-border/60 text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed py-10 text-xs"
            >
              <Sparkles class="size-4" />
              暂无版本信息
            </div>
          </template>
        </Tabs>
      </div>
    </DialogContent>
  </Dialog>
</template>
