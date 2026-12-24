<script setup lang="ts">
import { Check, ChevronDown, CircleAlert, Download, ExternalLink, FolderOpen, Info, Loader, RefreshCcw, ScanFace, Trash2, X } from "@lucide/vue"
import { toast } from "vue-sonner"

import {
  getRecognitionAdapter,
  isRecognitionModelBusy,
  resolveRecognitionCapabilities,
  type RecognitionModelEvent,
  type RecognitionModelStatus,
  type RecognitionVersionInfo,
  type RecognitionVersionList,
} from "@app/core/adapters/recognition"
import { openUrl } from "@app/core/adapters/utils"
import ResponsiveDialog from "@app/core/components/custom/dialog/ResponsiveDialog.vue"
import useDevice from "@app/core/hooks/useDevice"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Progress } from "@shadcn/ui/progress"

/** 固定工具仓的 GitHub Releases 页面 */
const GITHUB_RELEASES_URL = "https://github.com/muxidream-cn/re1999-character-toolkit/releases"

const open = defineModel<boolean>("open", { default: false })
const emit = defineEmits<{ changed: [] }>()
const { isMobile } = useDevice()

const adapter = getRecognitionAdapter()
const capabilities = resolveRecognitionCapabilities(adapter)

const loading = ref(false)
const refreshing = ref(false)
const loadError = ref("")
const versionList = ref<RecognitionVersionList | null>(null)
const status = ref<RecognitionModelStatus | null>(null)

const pendingDeleteVersion = ref("")
const manualHelpOpen = ref(false)
const deletingVersion = ref("")
const applyingVersion = ref("")
const applyingLocalOnly = ref(false)
const applyState = ref("")
const applyError = ref("")
const cancelRequested = ref(false)
const progressFile = ref<string | null>(null)
const progressDownloaded = ref(0)
const progressTotal = ref(0)
const progressFilesCompleted = ref(0)
const progressFilesTotal = ref(0)

let unsubscribeModel: (() => void) | null = null
let disposed = false

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

const formatPublishedAt = (value: string | null) => {
  if (!value) return "发布时间未知"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}

/** 手动放置模型文件时的目录结构示意 */
const placementTree = [
  "<版本号>/",
  "├── manifest.json",
  "├── models/",
  "│   ├── head_detect_v2.0_s/model.onnx",
  "│   └── ccip-caformer-24-randaug-pruned/model_feat.onnx",
  "└── review_model/",
  "    ├── review_embeddings.f32",
  "    └── review_labels.json",
].join("\n")

const versions = computed(() => versionList.value?.versions ?? [])
const activeVersion = computed(() => versionList.value?.activeVersion ?? status.value?.version ?? null)
const latestVersion = computed(() => versionList.value?.latestVersion ?? null)
const resourceRoot = computed(() => status.value?.resourceRoot ?? "")
const applying = computed(() => applyingVersion.value !== "")
const busy = computed(() => applying.value || !!deletingVersion.value || isRecognitionModelBusy(status.value))

const applyStageLabel = computed(() => {
  switch (applyState.value) {
    case "downloading":
      return "正在下载或复用模型文件"
    case "verifying":
      return "正在校验模型文件"
    case "importing":
      return "正在切换模型版本"
    default:
      return "正在处理"
  }
})

const progressPercent = computed(() => {
  if (applyState.value === "verifying" || applyState.value === "importing") return 100
  if (progressTotal.value <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((progressDownloaded.value / progressTotal.value) * 100)))
})

const summaryText = computed(() => {
  if (!capabilities.supported) return "当前平台暂不支持角色识别模型管理"
  const installedCount = status.value?.installedVersions.length ?? 0
  const parts = [
    activeVersion.value ? `当前使用 v${activeVersion.value}` : "尚未安装当前版本",
    latestVersion.value ? `最新版本 v${latestVersion.value}` : "",
    `已安装 ${installedCount} 个版本`,
  ].filter(Boolean)
  return parts.join(" · ")
})

/**
 * 用本地状态同步版本列表的安装/当前使用标记，不触发任何网络请求
 * @param next 最新模型状态
 */
const applyLocalStatus = (next: RecognitionModelStatus) => {
  status.value = next
  const installedByVersion = new Map(next.installedVersions.map((item) => [item.version, item]))
  if (versionList.value) {
    versionList.value = {
      ...versionList.value,
      activeVersion: next.version,
      versions: versionList.value.versions.map((item) => {
        const local = installedByVersion.get(item.version)
        return {
          ...item,
          active: next.version === item.version,
          installed: !!local,
          modelShared: local?.modelShared ?? false,
          headModelBytes: local?.headModelBytes ?? item.headModelBytes,
          ccipModelBytes: local?.ccipModelBytes ?? item.ccipModelBytes,
          modelBytes: local?.modelBytes ?? item.modelBytes,
          vectorBytes: local?.vectorBytes ?? item.vectorBytes,
        }
      }),
    }
  }
}

const loadStatus = async () => {
  if (!capabilities.supported) {
    status.value = null
    return
  }
  try {
    const next = await adapter.getModelStatus()
    if (disposed) return
    status.value = next
  } catch (error) {
    console.error("读取角色识别模型状态失败:", error)
  }
}

const loadVersions = async (forceRefresh = false) => {
  if (!capabilities.supported) return
  if (forceRefresh) refreshing.value = true
  else loading.value = true
  loadError.value = ""
  try {
    const list = await adapter.listVersions({ refresh: forceRefresh })
    if (disposed) return
    versionList.value = list
  } catch (error) {
    if (disposed) return
    loadError.value = messageOf(error)
    console.error("获取角色识别模型版本列表失败:", error)
  } finally {
    if (!disposed) {
      loading.value = false
      refreshing.value = false
    }
  }
}

/**
 * 计算已安装版本对应的本地模型目录
 * @param item 版本信息
 */
const versionFolderPath = (item: RecognitionVersionInfo) => {
  const root = (status.value?.resourceRoot ?? "").replace(/[\\/]+$/, "")
  if (!root) return ""
  if (item.active || item.version === activeVersion.value) {
    return status.value?.modelDir || `${root}/current`
  }
  return `${root}/${item.version}`
}

/**
 * 在系统文件管理器中打开该版本的本地模型目录
 * @param item 版本信息
 */
const openVersionFolder = async (item: RecognitionVersionInfo) => {
  const folder = versionFolderPath(item)
  if (!folder) {
    toast.error("未找到本地模型目录")
    return
  }
  try {
    await adapter.openResourceFolder(folder)
  } catch (error) {
    toast.error(messageOf(error))
  }
}

const requestDelete = (item: RecognitionVersionInfo) => {
  if (busy.value || !item.installed) return
  pendingDeleteVersion.value = item.version
}

const confirmDelete = async (item: RecognitionVersionInfo) => {
  if (busy.value || !item.installed) return
  deletingVersion.value = item.version
  pendingDeleteVersion.value = ""
  try {
    const next = await adapter.removeVersion(item.version)
    if (disposed) return
    const modelShared = item.modelShared
    applyLocalStatus(next)
    toast.success(
      modelShared
        ? `已删除 v${item.version}：识别模型仍被其他版本引用，仅删除了该版本的向量文件`
        : `已完全删除 v${item.version}（含识别模型与向量文件）`
    )
    emit("changed")
  } catch (error) {
    if (disposed) return
    toast.error(messageOf(error))
    await loadStatus()
  } finally {
    if (!disposed) deletingVersion.value = ""
  }
}

const cancelApply = async () => {
  if (!applying.value || cancelRequested.value) return
  cancelRequested.value = true
  try {
    await adapter.cancelInstall()
  } catch (error) {
    cancelRequested.value = false
    toast.error(messageOf(error))
  }
}

/**
 * 下载/切换到指定版本（点击版本卡片触发）
 * @param item 目标版本信息
 */
const applyVersionItem = async (item: RecognitionVersionInfo) => {
  if (busy.value || item.active || pendingDeleteVersion.value === item.version) return
  const version = item.version
  const wasInstalled = item.installed
  pendingDeleteVersion.value = ""
  applyingVersion.value = version
  applyingLocalOnly.value = wasInstalled
  applyState.value = "downloading"
  applyError.value = ""
  cancelRequested.value = false
  progressFile.value = null
  progressDownloaded.value = 0
  progressTotal.value = 0
  progressFilesCompleted.value = 0
  progressFilesTotal.value = 0
  try {
    const next = await adapter.applyVersion(version)
    if (disposed) return
    applyLocalStatus(next)
    if (cancelRequested.value) toast.message(`已取消切换到 v${version}`)
    else toast.success(wasInstalled ? `已切换到模型版本 v${version}` : `模型版本 v${version} 已安装并启用`)
    emit("changed")
  } catch (error) {
    if (disposed) return
    if (cancelRequested.value) {
      toast.message(`已取消切换到 v${version}`)
    } else {
      applyError.value = messageOf(error)
      toast.error(applyError.value)
    }
    await loadStatus()
  } finally {
    if (!disposed) {
      applyingVersion.value = ""
      applyingLocalOnly.value = false
      applyState.value = ""
      cancelRequested.value = false
    }
  }
}

/** 检查更新：强制刷新 GitHub Releases 列表并提示结果 */
const checkForUpdates = async () => {
  if (loading.value || refreshing.value || busy.value) return
  await loadVersions(true)
  if (disposed) return
  if (loadError.value) {
    toast.error(loadError.value)
    return
  }
  const warning = versionList.value?.warning
  if (warning) {
    toast.warning(warning)
    return
  }
  const latest = versionList.value?.latestVersion ?? null
  if (!latest) {
    toast.message("暂未获取到可用版本")
    return
  }
  const active = versionList.value?.activeVersion ?? status.value?.version ?? null
  if (active === latest) toast.success(`当前已是最新版本 v${latest}`)
  else if (!active) toast.message(`最新版本为 v${latest}`)
  else toast.message(`发现新版本 v${latest}`, { description: `当前使用 v${active}` })
}

/** 在浏览器中打开工具仓 GitHub Releases 页面 */
const openGithub = async () => {
  try {
    await openUrl(GITHUB_RELEASES_URL)
  } catch (error) {
    toast.error(messageOf(error))
  }
}

const handleModelEvent = (event: RecognitionModelEvent) => {
  if (disposed || !applyingVersion.value) return
  if (event.state === "downloading" || event.state === "verifying" || event.state === "importing") {
    // 本地离线切换只发 importing，收到 downloading 说明确实在下载，需展示进度
    if (event.state === "downloading") applyingLocalOnly.value = false
    applyState.value = event.state
    progressFile.value = event.currentFile
    progressDownloaded.value = event.downloadedBytes
    progressTotal.value = event.totalBytes
    progressFilesCompleted.value = event.filesCompleted
    progressFilesTotal.value = event.filesTotal
  }
}

watch(open, (visible) => {
  if (!visible) {
    pendingDeleteVersion.value = ""
    manualHelpOpen.value = false
    return
  }
  applyError.value = ""
  pendingDeleteVersion.value = ""
  manualHelpOpen.value = false
  void loadStatus()
  void loadVersions(false)
})

onMounted(async () => {
  if (!capabilities.supported) return
  try {
    const unlisten = await adapter.subscribeModelEvents({ onEvent: handleModelEvent })
    if (disposed) {
      unlisten()
      return
    }
    unsubscribeModel = unlisten
  } catch (error) {
    console.error("订阅模型安装事件失败:", error)
  }
})

onBeforeUnmount(() => {
  disposed = true
  unsubscribeModel?.()
  unsubscribeModel = null
})
</script>

<template>
  <ResponsiveDialog
    v-model:open="open"
    title="本地推理模型版本管理"
    description="向量文件来自 muxidream-cn/re1999-character-toolkit"
    dialog-class="border-border/60 bg-card/95 backdrop-blur-2xl sm:max-w-[620px]"
    footer-class="border-border/60 bg-card/80 flex-wrap border-t px-5 py-3"
    hide-mobile-footer
  >
    <template #header>
      <div class="border-border/60 from-primary/15 via-card/90 to-card/95 border-b bg-gradient-to-br px-5 py-4">
        <div class="flex items-start gap-3 text-left">
          <div class="bg-primary/15 text-primary ring-primary/25 flex size-10 shrink-0 items-center justify-center rounded-xl ring-1">
            <ScanFace class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex flex-col gap-1">
              <div class="text-base font-semibold tracking-tight">本地推理模型版本管理</div>
              <p class="text-muted-foreground text-xs leading-relaxed">向量文件来自 muxidream-cn/re1999-character-toolkit</p>
            </div>
          </div>
        </div>
      </div>
    </template>

    <div class="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto px-5 py-4">
      <div class="flex flex-col gap-4">
        <template v-if="capabilities.supported">
          <div class="border-border/60 bg-muted/20 rounded-xl border p-3 text-left">
            <p class="text-muted-foreground text-xs leading-relaxed">{{ summaryText }}</p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" :disabled="loading || refreshing || busy" @click="checkForUpdates">
              <Loader v-if="refreshing || loading" class="size-3.5 animate-spin" />
              <RefreshCcw v-else class="size-3.5" />
              {{ refreshing ? "检查更新中..." : "检查更新" }}
            </Button>
            <Button size="sm" @click="openGithub">
              <ExternalLink class="size-3.5" />
              打开 GitHub
            </Button>
          </div>

          <div v-if="applying && !applyingLocalOnly" class="border-primary/30 bg-primary/5 flex flex-col gap-2 rounded-xl border p-3 text-left">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="flex items-center gap-1.5 font-medium">
                <Loader class="text-primary size-3.5 animate-spin" />
                {{ applyStageLabel }} v{{ applyingVersion }}
              </span>
              <span class="text-muted-foreground tabular-nums">{{ progressPercent }}%</span>
            </div>
            <Progress :model-value="progressPercent" class="h-2" />
            <div class="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span v-if="progressFile" class="max-w-full truncate font-mono" :title="progressFile">{{ progressFile }}</span>
              <span class="tabular-nums">
                {{ formatBytes(progressDownloaded) }}<template v-if="progressTotal > 0"> / {{ formatBytes(progressTotal) }}</template>
                <template v-if="progressFilesTotal"> · {{ progressFilesCompleted }}/{{ progressFilesTotal }} 个文件</template>
              </span>
            </div>
            <div v-if="applyState === 'downloading'" class="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" :disabled="cancelRequested" @click="cancelApply">
                <X class="size-3.5" />
                {{ cancelRequested ? "正在取消..." : "取消" }}
              </Button>
              <span class="text-muted-foreground text-[11px]">已通过校验的文件会保留，重试时自动跳过。</span>
            </div>
          </div>

          <Alert v-if="applyError" variant="destructive">
            <CircleAlert />
            <AlertTitle>版本切换失败</AlertTitle>
            <AlertDescription>{{ applyError }}</AlertDescription>
          </Alert>

          <Alert v-if="versionList?.warning">
            <CircleAlert />
            <AlertTitle>版本列表可能不是最新</AlertTitle>
            <AlertDescription>{{ versionList.warning }}</AlertDescription>
          </Alert>

          <div
            v-if="loading && !versions.length"
            class="border-border/60 bg-background/30 text-muted-foreground flex items-center justify-center gap-2 rounded-xl border px-4 py-10 text-xs"
          >
            <Loader class="size-3.5 animate-spin" />
            正在获取版本列表…
          </div>

          <div
            v-else-if="loadError && !versions.length"
            class="border-destructive/30 bg-destructive/5 flex flex-col items-center gap-2 rounded-xl border px-4 py-8 text-center"
          >
            <CircleAlert class="text-destructive size-6" />
            <p class="text-destructive text-xs break-words">{{ loadError }}</p>
            <Button variant="outline" size="sm" :disabled="loading" @click="loadVersions(false)">
              <RefreshCcw class="size-3.5" />
              重试
            </Button>
          </div>

          <div
            v-else-if="!versions.length"
            class="border-border/60 bg-background/30 flex flex-col items-center justify-center gap-2 rounded-xl border px-4 py-10 text-center"
          >
            <ScanFace class="text-muted-foreground size-6" />
            <p class="text-sm font-medium">暂无可用的模型版本</p>
            <p class="text-muted-foreground text-xs">请检查网络后刷新版本列表，或按下方说明手动放置模型文件。</p>
            <Button variant="outline" size="sm" :disabled="loading || refreshing" @click="loadVersions(true)">
              <RefreshCcw class="size-3.5" />
              检查更新
            </Button>
          </div>

          <div v-else class="flex flex-col gap-2">
            <div
              v-for="item in versions"
              :key="item.version"
              class="border-border/60 bg-muted/20 flex flex-col gap-2 rounded-xl border p-3 text-left transition-colors"
              :class="{
                'border-primary/60 bg-primary/10': item.active,
                'hover:border-primary/40 hover:bg-muted/40 cursor-pointer': !item.active && !busy && pendingDeleteVersion !== item.version,
              }"
              role="button"
              :tabindex="item.active || busy || pendingDeleteVersion === item.version ? -1 : 0"
              :aria-label="item.active ? `当前使用 v${item.version}` : item.installed ? `切换到 v${item.version}` : `下载并切换到 v${item.version}`"
              @click="applyVersionItem(item)"
              @keydown.enter.self.prevent="applyVersionItem(item)"
              @keydown.space.self.prevent="applyVersionItem(item)"
            >
              <div class="flex items-center justify-between gap-3">
                <div class="min-w-0 flex-1 text-left">
                  <div class="flex flex-wrap items-center gap-2">
                    <p class="font-mono text-xs font-medium">v{{ item.version }}</p>
                    <Badge v-if="item.latest" variant="default" class="h-5 px-1.5 text-[10px]">最新</Badge>
                    <Badge v-if="item.active" variant="default" class="h-5 gap-1 px-1.5 text-[10px]">
                      <Check class="size-3" />
                      当前使用
                    </Badge>
                    <Badge v-else-if="item.installed" variant="outline" class="h-5 gap-1 px-1.5 text-[10px]">
                      <Download class="size-3" />
                      本地已安装
                    </Badge>
                    <Badge v-if="item.prerelease" variant="outline" class="h-5 px-1.5 text-[10px]">预发布</Badge>
                  </div>
                  <div class="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                    <template v-if="item.installed">
                      <span class="tabular-nums">头部检测模型 {{ formatBytes(item.headModelBytes) }}</span>
                      <span class="tabular-nums">CCIP 模型 {{ formatBytes(item.ccipModelBytes) }}</span>
                      <span class="tabular-nums">向量 {{ formatBytes(item.vectorBytes) }}</span>
                      <span>{{ formatPublishedAt(item.publishedAt) }}</span>
                      <span v-if="item.modelShared" class="text-primary">识别模型已与其他版本共享</span>
                    </template>
                    <span v-else-if="item.sizeBytes" class="tabular-nums">发布资产约 {{ formatBytes(item.sizeBytes) }}</span>
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <template v-if="pendingDeleteVersion === item.version">
                    <Button
                      variant="destructive"
                      size="sm"
                      class="bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-700"
                      :disabled="busy"
                      @click.stop="confirmDelete(item)"
                    >
                      <Loader v-if="deletingVersion === item.version" class="size-3.5 animate-spin" />
                      <Trash2 v-else class="size-3.5" />
                      {{ item.modelShared ? "确认删除" : "全删（含模型）" }}
                    </Button>
                    <Button variant="ghost" size="sm" :disabled="!!deletingVersion" @click.stop="pendingDeleteVersion = ''"> 取消 </Button>
                  </template>
                  <template v-else>
                    <Button
                      v-if="item.installed && capabilities.canChangeResourceFolder"
                      variant="outline"
                      size="icon-sm"
                      aria-label="打开本地模型文件夹"
                      title="打开该版本模型所在的本地文件夹"
                      @click.stop="openVersionFolder(item)"
                    >
                      <FolderOpen class="size-3.5" />
                    </Button>
                    <Button
                      v-if="item.installed"
                      variant="destructive"
                      size="icon-sm"
                      class="bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-700"
                      :disabled="busy"
                      aria-label="删除本地版本"
                      :title="item.modelShared ? '删除该版本（识别模型仍被其他版本引用，仅删除向量文件）' : '删除该版本（含识别模型）'"
                      @click.stop="requestDelete(item)"
                    >
                      <Trash2 class="size-3.5" />
                    </Button>
                  </template>
                </div>
              </div>
              <p
                v-if="pendingDeleteVersion === item.version"
                class="text-[11px] leading-relaxed"
                :class="item.modelShared ? 'text-muted-foreground' : 'text-destructive'"
              >
                <template v-if="item.modelShared">
                  该版本的识别模型仍被其他本地版本引用，确认后只移除本版本的向量文件与清单，识别模型保留。
                </template>
                <template v-else>
                  这是最后一个使用该识别模型的版本，全删将同时删除识别模型（约 {{ formatBytes(item.modelBytes) }}）与向量文件。
                </template>
              </p>
            </div>
          </div>

          <p class="text-muted-foreground flex items-start gap-1.5 text-left text-[11px]">
            <Info class="mt-0.5 size-3.5 shrink-0" />
            <span>多个版本间内容相同的识别模型文件使用硬链接复用（同卷只保留一份数据），不会重复占用磁盘空间。</span>
          </p>

          <div
            v-if="capabilities.canChangeResourceFolder"
            class="border-border/60 bg-background/30 text-muted-foreground flex flex-col rounded-lg border text-left text-[11px]"
          >
            <button
              type="button"
              class="hover:bg-muted/30 flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 transition-colors"
              :aria-expanded="manualHelpOpen"
              @click="manualHelpOpen = !manualHelpOpen"
            >
              <span class="flex items-center gap-2">
                <Info class="size-3.5 shrink-0" />
                手动导入说明（点击{{ manualHelpOpen ? "收起" : "展开" }}）
              </span>
              <ChevronDown class="size-3.5 shrink-0 transition-transform" :class="{ 'rotate-180': manualHelpOpen }" />
            </button>
            <div v-if="manualHelpOpen" class="border-border/60 flex cursor-text flex-col gap-2 border-t px-3 py-2 select-text">
              <p class="break-words">
                手动下载模型后，在资源目录
                <code class="bg-background/70 rounded px-1 py-0.5 font-mono break-all">{{ resourceRoot || "资源目录" }}</code>
                下新建与清单 <code class="bg-background/70 rounded px-1 py-0.5 font-mono">version</code> 同名的版本文件夹（如
                <code class="bg-background/70 rounded px-1 py-0.5 font-mono">0.1.0</code>，也可直接放入
                <code class="bg-background/70 rounded px-1 py-0.5 font-mono">current/</code>），按下面结构放置文件（相对路径必须与清单
                <code class="bg-background/70 rounded px-1 py-0.5 font-mono">files[].path</code> 一致）：
              </p>
              <pre class="bg-background/70 overflow-x-auto rounded-md p-2 font-mono text-[10px] leading-relaxed">{{ placementTree }}</pre>
              <p class="break-words">全部文件大小与 SHA256 校验通过后，即可在版本列表中看到并离线切换；放入 current/ 则直接作为当前模型生效。</p>
            </div>
          </div>
        </template>

        <Alert v-else>
          <Info />
          <AlertTitle>当前平台暂不支持角色识别</AlertTitle>
          <AlertDescription>角色识别模型版本管理仅在支持本地推理的应用端可用。</AlertDescription>
        </Alert>
      </div>
    </div>
  </ResponsiveDialog>
</template>
