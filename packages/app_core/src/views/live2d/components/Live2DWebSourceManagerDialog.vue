<script setup lang="ts">
import {
  CircleAlert,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  Loader,
  Plus,
  RefreshCcw,
  Search,
  Settings2,
  Trash2,
  TriangleAlert,
} from "@lucide/vue"
import { toast } from "vue-sonner"

import {
  getLive2DAdapter,
  type Live2DCacheUsage,
  type Live2DRemoteDownloadProgress,
  type Live2DSource,
  type Live2DSourceRef,
  type RemoteLive2DModelInfo,
} from "@app/core/adapters/live2d"
import { openUrl } from "@app/core/adapters/utils"
import useGithubListingCache from "@app/core/hooks/useGithubListingCache"
import useSettings from "@app/core/hooks/useSettings"
import { useLive2DSourceStore } from "@app/core/stores/useLive2DSourceStore"
import { clearGithubListingCache } from "@app/core/utils/githubListingCache"
import { WEB_LOCAL_LIVE2D_ROOT, formatCacheTime, formatStorageBytes } from "@app/core/utils/live2dCache"
import { buildLive2DModelsCacheKey, isRemoteLive2DModelInfoList, normalizeRemoteLive2DModels } from "@app/core/utils/live2dRemoteListing"
import { buildGithubSourceRoot, type Live2DSourceChange } from "@app/core/utils/live2dSource"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@shadcn/ui/dialog"
import { Input } from "@shadcn/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@shadcn/ui/select"

import Live2DSourceManagerDialog from "./Live2DSourceManagerDialog.vue"

const open = defineModel<boolean>("open", { default: false })
const emit = defineEmits<{
  (event: "change", payload: Live2DSourceChange): void
  (event: "models-changed", payload: { action: "download" | "delete" | "clear"; modelName?: string; root?: string }): void
}>()

const adapter = getLive2DAdapter()
const settings = useSettings()
const sourceStore = useLive2DSourceStore()

const sourceManagerOpen = ref(false)
const searchQuery = ref("")
const actionError = ref("")
const listError = ref("")
const downloadedModels = ref<readonly string[]>([])
const loadingDownloaded = ref(false)
const cacheUsage = ref<readonly Live2DCacheUsage[]>([])
const loadingUsage = ref(false)
const downloadingModel = ref("")
const downloadProgress = ref<Live2DRemoteDownloadProgress | null>(null)
const deletingModel = ref("")
const clearing = ref(false)
const clearConfirm = ref(false)

let downloadedSeed = 0
let usageSeed = 0

const currentSource = computed<Live2DSource | null>(() => sourceStore.selectedSource)
const sourceRoot = computed(() => (currentSource.value ? buildGithubSourceRoot(currentSource.value) : ""))

const toSourceRef = (source: Live2DSource): Live2DSourceRef => ({
  owner: source.owner,
  repo: source.repo,
  repoName: source.repoName,
  branch: source.branch,
  rolesPath: source.rolesPath,
})

const selectedSourceId = computed({
  get: () => sourceStore.selectedSourceId || "",
  set: (value: string) => {
    if (!value || value === sourceStore.selectedSourceId) return
    const previous = sourceStore.selectedSource
    sourceStore.selectSource(value)
    const next = sourceStore.sources.find((source) => source.id === value) ?? null
    if (!next) return
    settings.setValue("live2d.resourcePath", buildGithubSourceRoot(next))
    emit("change", { action: "select", source: next, previous })
  },
})

const githubSourceUrl = computed(() => {
  const source = currentSource.value
  if (!source) return ""
  const encodePath = (value: string) =>
    value
      .split("/")
      .filter(Boolean)
      .map((segment) => encodeURIComponent(segment))
      .join("/")
  const base = `https://github.com/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}`
  const branch = encodePath(source.branch)
  if (!branch) return base
  const rolesPath = encodePath(source.rolesPath)
  return rolesPath ? `${base}/tree/${branch}/${rolesPath}` : `${base}/tree/${branch}`
})

const openGithubSource = async () => {
  const url = githubSourceUrl.value
  if (!url) return
  try {
    await openUrl(url)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "打开 GitHub 页面失败")
  }
}

/** 仅读取本地已下载模型与缓存占用，不联网 */
const loadDownloadedModels = async () => {
  const root = sourceRoot.value
  const seed = ++downloadedSeed
  listError.value = ""
  if (!root || !adapter.supported) {
    downloadedModels.value = []
    loadingDownloaded.value = false
    return
  }
  loadingDownloaded.value = true
  try {
    const result = await adapter.listModels(root)
    if (seed !== downloadedSeed) return
    downloadedModels.value = result
  } catch (error) {
    if (seed !== downloadedSeed) return
    downloadedModels.value = []
    listError.value = error instanceof Error ? error.message : String(error)
    console.error("读取模型源本地缓存列表失败:", error)
  } finally {
    if (seed === downloadedSeed) loadingDownloaded.value = false
  }
}

const loadCacheUsage = async () => {
  const reader = adapter.getResourceCacheUsage
  if (!reader) {
    cacheUsage.value = []
    return
  }
  const seed = ++usageSeed
  loadingUsage.value = true
  try {
    const result = await reader()
    if (seed !== usageSeed) return
    cacheUsage.value = result
  } catch (error) {
    if (seed !== usageSeed) return
    console.error("统计模型源缓存占用失败:", error)
  } finally {
    if (seed === usageSeed) loadingUsage.value = false
  }
}

const refreshLocalState = async () => {
  await Promise.all([loadDownloadedModels(), loadCacheUsage()])
}

const {
  data: remoteListingData,
  loading: refreshingRemote,
  error: remoteListError,
  fetchedAt: listingFetchedAt,
  stale: listingStale,
  fromCache: listingFromCache,
  refresh: refreshRemoteList,
  reloadCache: reloadRemoteListingCache,
} = useGithubListingCache<RemoteLive2DModelInfo[]>({
  cacheKey: () => {
    const source = currentSource.value
    if (!source || !open.value) return ""
    return buildLive2DModelsCacheKey(source)
  },
  validate: isRemoteLive2DModelInfoList,
  fetcher: async () => {
    const source = currentSource.value
    if (!source) throw new Error("尚未选择模型源")
    const result = await adapter.inspectRemoteModels(toSourceRef(source))
    if (!isRemoteLive2DModelInfoList(result)) throw new Error("远程模型列表响应格式无效，请刷新重试")
    return normalizeRemoteLive2DModels(result)
  },
})

const remoteModels = computed<readonly RemoteLive2DModelInfo[]>(() => remoteListingData.value ?? [])
const downloadedSet = computed(() => new Set(downloadedModels.value))

interface ModelRow extends RemoteLive2DModelInfo {
  /** 是否来自远程仓库列表 */
  remote: boolean
  /** 是否已下载到 IndexedDB */
  installed: boolean
}

/** 远程列表与本地已下载模型合并：远程独有显示可下载，本地独有仍可删除 */
const modelRows = computed<ModelRow[]>(() => {
  const merged = new Map<string, ModelRow>()
  for (const item of remoteModels.value) {
    merged.set(item.name, { ...item, remote: true, installed: downloadedSet.value.has(item.name) })
  }
  for (const name of downloadedModels.value) {
    if (merged.has(name)) continue
    merged.set(name, { name, kind: "live2d", supported: true, remote: false, installed: true })
  }
  return [...merged.values()].sort((left, right) => left.name.localeCompare(right.name))
})

const filteredRows = computed(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  if (!keyword) return modelRows.value
  return modelRows.value.filter((row) => row.name.toLowerCase().includes(keyword))
})

const currentUsage = computed<Live2DCacheUsage | null>(() => cacheUsage.value.find((entry) => entry.root === sourceRoot.value) ?? null)
const totalRemoteBytes = computed(() =>
  cacheUsage.value.filter((entry) => entry.root !== WEB_LOCAL_LIVE2D_ROOT).reduce((sum, entry) => sum + entry.bytes, 0)
)

const downloadStatusText = computed(() => {
  if (!downloadingModel.value) return ""
  const progress = downloadProgress.value
  if (!progress) return `正在下载 ${downloadingModel.value}…`
  return `正在下载 ${downloadingModel.value}（${progress.completedFiles}/${progress.totalFiles} 个文件）`
})

const unsupportedLabel = (row: ModelRow) => (row.kind === "spine" ? "Spine 暂不支持" : "非 Live2D 模型")

const refreshRemote = () => {
  if (refreshingRemote.value) return
  void refreshRemoteList()
}

const handleDownload = async (row: ModelRow) => {
  const source = currentSource.value
  if (!source || !row.supported || row.installed || downloadingModel.value || deletingModel.value) return
  const downloader = adapter.downloadRemoteModel
  if (!downloader) {
    toast.error("当前端暂不支持下载模型")
    return
  }
  downloadingModel.value = row.name
  downloadProgress.value = null
  actionError.value = ""
  try {
    await downloader(toSourceRef(source), row.name, (progress) => {
      if (downloadingModel.value === row.name) downloadProgress.value = progress
    })
    await refreshLocalState()
    emit("models-changed", { action: "download", modelName: row.name, root: sourceRoot.value })
    toast.success(`已下载模型 ${row.name}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : "下载模型失败"
    actionError.value = message
    toast.error(message)
    console.error("下载远程 Live2D 模型失败:", error)
    await refreshLocalState()
  } finally {
    downloadingModel.value = ""
    downloadProgress.value = null
  }
}

const handleDelete = async (row: ModelRow) => {
  const source = currentSource.value
  const root = sourceRoot.value
  if (!source || !root || !row.installed || deletingModel.value || downloadingModel.value === row.name) return
  deletingModel.value = row.name
  actionError.value = ""
  try {
    await adapter.deleteModel(root, row.name)
    await refreshLocalState()
    emit("models-changed", { action: "delete", modelName: row.name, root: sourceRoot.value })
    toast.success(`已删除本地模型 ${row.name}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : "删除模型失败"
    actionError.value = message
    toast.error(message)
    console.error("删除 Live2D 模型缓存失败:", error)
  } finally {
    deletingModel.value = ""
  }
}

const handleClearCache = async () => {
  const source = currentSource.value
  if (!source || clearing.value) return
  clearing.value = true
  actionError.value = ""
  try {
    await adapter.clearSourceCache?.(source)
    clearGithubListingCache(buildLive2DModelsCacheKey(source))
    clearConfirm.value = false
    reloadRemoteListingCache()
    await refreshLocalState()
    emit("models-changed", { action: "clear" })
    toast.success(`已清除模型源缓存 ${source.owner}/${source.repo}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : "清除模型源缓存失败"
    actionError.value = message
    toast.error(message)
    console.error("清除模型源缓存失败:", error)
  } finally {
    clearing.value = false
  }
}

const resetInteractionState = () => {
  actionError.value = ""
  listError.value = ""
  clearConfirm.value = false
  searchQuery.value = ""
}

/**
 * 复用管理源弹窗的变更处理：仅在影响当前生效来源时改写资源路径
 * @param payload
 */
const handleSourceChange = (payload: Live2DSourceChange) => {
  const currentRoot = (settings.getValue("live2d.resourcePath") ?? "").trim()
  const previousRoot = payload.previous ? buildGithubSourceRoot(payload.previous) : ""
  const affectsCurrent = payload.action === "select" || payload.action === "add" || (Boolean(previousRoot) && currentRoot === previousRoot)
  if (affectsCurrent) {
    settings.setValue("live2d.resourcePath", payload.source ? buildGithubSourceRoot(payload.source) : "")
  }
  if ((payload.action === "remove" || payload.action === "branch") && payload.previous) {
    clearGithubListingCache(buildLive2DModelsCacheKey(payload.previous))
  }
  emit("change", payload)
}

watch(open, (visible) => {
  if (!visible) {
    sourceManagerOpen.value = false
    resetInteractionState()
    return
  }
  resetInteractionState()
  void refreshLocalState()
})

watch(
  () => sourceStore.selectedSourceId,
  () => {
    resetInteractionState()
    if (open.value) void refreshLocalState()
  }
)
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="border-border/60 bg-card/95 max-h-[88vh] gap-0 overflow-hidden p-0 shadow-[0_28px_90px_-36px_rgba(99,102,241,0.75)] backdrop-blur-2xl sm:max-w-[660px]"
      @pointer-down-outside.prevent
    >
      <div class="border-border/60 from-primary/15 via-card/90 to-card/95 border-b bg-gradient-to-br px-5 py-4">
        <div class="flex items-start gap-3 text-left">
          <div class="bg-primary/15 text-primary ring-primary/25 flex size-10 shrink-0 items-center justify-center rounded-xl ring-1">
            <Globe class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <DialogHeader class="gap-1">
              <DialogTitle class="text-base font-semibold tracking-tight">管理 GitHub 的 Live2D 模型</DialogTitle>
              <DialogDescription class="text-muted-foreground text-xs leading-relaxed">
                默认只显示已缓存内容，点击刷新才请求仓库角色列表（缓存 1 天）。
              </DialogDescription>
            </DialogHeader>
          </div>
        </div>
      </div>

      <div class="flex max-h-[64vh] flex-col gap-3 overflow-y-auto px-5 py-4">
        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <p class="text-xs font-medium">GitHub 源</p>
            </div>
            <div class="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                class="text-muted-foreground hover:text-foreground"
                :disabled="!currentSource"
                :title="githubSourceUrl ? `在浏览器中打开：${githubSourceUrl}` : '请先选择模型源'"
                @click="openGithubSource"
              >
                <ExternalLink class="size-3.5" />
                打开 GitHub
              </Button>
              <Button variant="ghost" size="sm" class="text-muted-foreground hover:text-foreground" @click="sourceManagerOpen = true">
                <Settings2 class="size-3.5" />
                GitHub 源
              </Button>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <div class="min-w-0 flex-1">
              <Select v-model="selectedSourceId" :disabled="!sourceStore.sources.length">
                <SelectTrigger class="w-full" aria-label="选择模型源">
                  <SelectValue
                    :placeholder="sourceStore.sources.length ? '请选择模型源' : '尚未配置模型源，请先添加 GitHub 仓库并选择角色父级文件夹'"
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="source in sourceStore.sources" :key="source.id" :value="source.id">
                    <span class="font-mono text-xs">
                      {{ source.owner }}/{{ source.repo }}@{{ source.branch }}
                      <span class="text-muted-foreground"> · {{ source.rolesPath }}</span>
                    </span>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <p v-if="!sourceStore.sources.length" class="text-muted-foreground text-[11px]">
            点击「管理源」添加 GitHub 仓库并选择角色父级文件夹，之后可在下方刷新角色列表并按需下载。
          </p>
        </div>

        <div class="border-border/50 border-t" />

        <div class="flex items-center gap-2">
          <div class="relative min-w-0 flex-1">
            <Search class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
            <Input
              v-model="searchQuery"
              class="pl-8"
              placeholder="搜索角色目录名…"
              aria-label="搜索 Live2D 角色"
              :disabled="!currentSource && !downloadedModels.length"
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            :disabled="!currentSource || refreshingRemote"
            title="重新请求 GitHub 仓库角色列表并更新 1 天缓存"
            @click="refreshRemote"
          >
            <RefreshCcw class="size-3.5" :class="{ 'animate-spin': refreshingRemote }" />
            {{ refreshingRemote ? "刷新中..." : "刷新列表" }}
          </Button>
        </div>

        <div class="text-muted-foreground flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
          <span class="flex items-center gap-2">
            <span>已下载 {{ downloadedModels.length }} 个 · 远程列表 {{ remoteModels.length }} 个</span>
            <span v-if="searchQuery.trim()">匹配 {{ filteredRows.length }} 个</span>
          </span>
          <span v-if="listingFetchedAt" class="flex items-center gap-1">
            <span>远程列表缓存于 {{ formatCacheTime(listingFetchedAt) }}</span>
            <Badge v-if="listingStale" variant="outline" class="h-4 px-1 text-[9px]">已过期，可刷新</Badge>
            <Badge v-else-if="listingFromCache" variant="secondary" class="h-4 px-1 text-[9px]">缓存</Badge>
          </span>
          <span v-else-if="currentSource">远程列表未缓存，点击「刷新列表」获取</span>
        </div>

        <div class="border-border/60 bg-muted/20 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5">
          <div class="min-w-0 flex-1">
            <p class="text-muted-foreground text-[11px]">缓存占用（当前模型源 / 全部远程源）</p>
            <p class="font-mono text-xs">
              {{ formatStorageBytes(currentUsage?.bytes ?? 0) }} · {{ currentUsage?.files ?? 0 }} 个文件
              <span class="text-muted-foreground"> / 共 {{ formatStorageBytes(totalRemoteBytes) }}</span>
            </p>
            <p v-if="downloadStatusText" class="text-primary mt-1 text-[11px]">{{ downloadStatusText }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              title="重新统计缓存占用"
              aria-label="重新统计缓存占用"
              :disabled="loadingUsage"
              @click="loadCacheUsage"
            >
              <RefreshCcw class="size-3.5" :class="{ 'animate-spin': loadingUsage }" />
            </Button>
            <template v-if="!clearConfirm">
              <Button
                variant="outline"
                size="sm"
                class="text-destructive hover:text-destructive"
                :disabled="!currentSource || clearing || Boolean(downloadingModel)"
                title="清除当前模型源的本地模型缓存与远程列表缓存"
                @click="clearConfirm = true"
              >
                <Trash2 class="size-3.5" />
                清除缓存
              </Button>
            </template>
            <template v-else>
              <Button
                variant="destructive"
                size="sm"
                class="bg-destructive hover:bg-destructive/90 text-white"
                :disabled="clearing"
                @click="handleClearCache"
              >
                <Loader v-if="clearing" class="size-3.5 animate-spin" />
                <Trash2 v-else class="size-3.5" />
                {{ clearing ? "清除中..." : "确认清除" }}
              </Button>
              <Button variant="ghost" size="sm" :disabled="clearing" @click="clearConfirm = false">取消</Button>
            </template>
          </div>
        </div>

        <Alert v-if="actionError" variant="destructive" class="bg-destructive/5">
          <CircleAlert />
          <AlertTitle class="text-xs">操作失败</AlertTitle>
          <AlertDescription class="text-[11px] leading-relaxed break-words">{{ actionError }}</AlertDescription>
        </Alert>

        <Alert v-if="listError" variant="destructive" class="bg-destructive/5">
          <CircleAlert />
          <AlertTitle class="text-xs">读取本地模型缓存失败</AlertTitle>
          <AlertDescription class="text-[11px] leading-relaxed break-words">{{ listError }}</AlertDescription>
        </Alert>

        <Alert v-if="remoteListError && !remoteModels.length" variant="destructive" class="bg-background/40">
          <CircleAlert />
          <AlertTitle class="text-xs">获取远程角色列表失败</AlertTitle>
          <AlertDescription class="flex flex-col gap-2 text-[11px] leading-relaxed">
            <p class="break-words">{{ remoteListError }}</p>
            <Button variant="outline" size="sm" class="w-fit" :disabled="refreshingRemote" @click="refreshRemote">
              <RefreshCcw class="size-3.5" />
              重新加载
            </Button>
          </AlertDescription>
        </Alert>

        <Alert v-if="remoteListError && remoteModels.length" variant="destructive" class="bg-background/40">
          <CircleAlert />
          <AlertTitle class="text-xs">刷新远程角色列表失败，当前显示上次缓存</AlertTitle>
          <AlertDescription class="flex flex-col gap-2 text-[11px] leading-relaxed">
            <p class="break-words">{{ remoteListError }}</p>
            <Button variant="outline" size="sm" class="w-fit" :disabled="refreshingRemote" @click="refreshRemote">
              <RefreshCcw class="size-3.5" />
              重新加载
            </Button>
          </AlertDescription>
        </Alert>

        <div
          v-if="!currentSource"
          class="border-border/60 bg-background/30 flex h-48 flex-col items-center justify-center gap-2 rounded-xl border text-center"
        >
          <FolderOpen class="text-muted-foreground size-5" />
          <p class="text-sm font-medium">尚未选择模型源</p>
          <Button size="sm" @click="sourceManagerOpen = true">
            <Plus class="size-3.5" />
            添加模型源
          </Button>
        </div>

        <div
          v-else-if="loadingDownloaded && !modelRows.length"
          class="border-border/60 bg-background/30 text-muted-foreground flex h-40 items-center justify-center gap-2 rounded-xl border text-xs"
        >
          <Loader class="size-4 animate-spin" />
          正在读取已下载模型…
        </div>

        <div
          v-else-if="modelRows.length && !filteredRows.length"
          class="border-border/60 bg-background/30 flex h-40 flex-col items-center justify-center gap-2 rounded-xl border text-center"
        >
          <Search class="text-muted-foreground size-5" />
          <p class="text-muted-foreground text-xs">没有匹配“{{ searchQuery.trim() }}”的角色目录</p>
          <Button variant="ghost" size="sm" @click="searchQuery = ''">清除搜索</Button>
        </div>

        <div v-else-if="filteredRows.length" class="border-border/60 bg-background/30 max-h-64 overflow-y-auto rounded-xl border p-1.5">
          <div class="flex flex-col gap-1" role="listbox" aria-label="模型源角色列表">
            <div
              v-for="row in filteredRows"
              :key="row.name"
              class="text-foreground bg-card/40 hover:border-border hover:bg-muted/50 flex w-full items-center justify-between gap-2 rounded-lg border border-transparent px-3 py-2 text-left transition-all"
              :class="{ 'opacity-70': !row.supported }"
            >
              <div class="flex min-w-0 flex-1 items-center justify-between gap-2">
                <span class="flex min-w-0 items-center gap-2">
                  <span
                    class="flex size-6 shrink-0 items-center justify-center rounded-md"
                    :class="row.installed ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'"
                  >
                    <FolderOpen class="size-3.5" />
                  </span>
                  <span class="min-w-0">
                    <span class="block truncate font-mono text-xs">{{ row.name }}</span>
                    <span class="text-muted-foreground block truncate font-mono text-[10px]"> {{ currentSource?.repoName }}/{{ row.name }} </span>
                  </span>
                </span>
                <span class="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                  <Badge v-if="!row.supported" variant="destructive" class="h-5 shrink-0 gap-1 px-1.5 text-[10px]">
                    <TriangleAlert class="size-3" />
                    {{ unsupportedLabel(row) }}
                  </Badge>
                  <Badge v-if="row.installed && !row.remote" variant="secondary" class="h-5 px-1.5 text-[10px]">仅本地缓存</Badge>
                  <Badge v-if="downloadingModel === row.name" variant="default" class="h-5 px-1.5 text-[10px]">下载中</Badge>
                </span>
              </div>

              <Button
                v-if="!row.installed"
                size="icon-sm"
                class="shrink-0 bg-emerald-500 text-white hover:bg-emerald-600"
                :disabled="!row.supported || Boolean(downloadingModel) || Boolean(deletingModel)"
                :aria-label="`下载 ${row.name}`"
                :title="row.supported ? `下载 ${row.name} 到浏览器本地存储` : unsupportedLabel(row)"
                @click="handleDownload(row)"
              >
                <Loader v-if="downloadingModel === row.name" class="size-3.5 animate-spin" />
                <Download v-else class="size-3.5" />
              </Button>
              <Button
                v-else
                size="icon-sm"
                class="bg-destructive hover:bg-destructive/90 shrink-0 text-white"
                :disabled="deletingModel === row.name || downloadingModel === row.name"
                :aria-label="`删除本地模型 ${row.name}`"
                :title="downloadingModel === row.name ? '模型正在下载，暂不可删除' : `删除本地模型 ${row.name}`"
                @click="handleDelete(row)"
              >
                <Loader v-if="deletingModel === row.name" class="size-3.5 animate-spin" />
                <Trash2 v-else class="size-3.5" />
              </Button>
            </div>
          </div>
        </div>

        <div v-else class="border-border/60 bg-background/30 flex h-44 flex-col items-center justify-center gap-2 rounded-xl border px-4 text-center">
          <FolderOpen class="text-muted-foreground size-6" />
          <template v-if="!listingFetchedAt">
            <p class="text-sm font-medium">尚未缓存远程角色列表</p>
            <p class="text-muted-foreground text-xs leading-relaxed">
              默认不请求 GitHub；点击「刷新列表」获取当前模型源的角色目录（结果缓存 1 天）。
            </p>
            <Button variant="outline" size="sm" :disabled="!currentSource || refreshingRemote" @click="refreshRemote">
              <RefreshCcw class="size-3.5" :class="{ 'animate-spin': refreshingRemote }" />
              刷新列表
            </Button>
          </template>
          <template v-else>
            <p class="text-sm font-medium">当前模型源没有可下载或已下载的模型</p>
            <Button variant="outline" size="sm" :disabled="!currentSource || refreshingRemote" @click="refreshRemote">
              <RefreshCcw class="size-3.5" :class="{ 'animate-spin': refreshingRemote }" />
              重新加载
            </Button>
          </template>
        </div>
      </div>

      <DialogFooter class="border-border/60 bg-card/80 border-t px-5 py-3">
        <Button variant="outline" size="sm" @click="open = false">关闭</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <Live2DSourceManagerDialog v-model:open="sourceManagerOpen" @change="handleSourceChange" />
</template>
