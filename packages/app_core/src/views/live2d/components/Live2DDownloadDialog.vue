<script setup lang="ts">
import { CircleAlert, Download, ExternalLink, FolderOpen, Loader, RefreshCcw, Search, Settings2, Trash2, TriangleAlert } from "@lucide/vue"
import { toast } from "vue-sonner"

import { getLive2DAdapter, type Live2DSource, type RemoteLive2DModelInfo } from "@app/core/adapters/live2d"
import { openUrl } from "@app/core/adapters/utils"
import useGithubListingCache from "@app/core/hooks/useGithubListingCache"
import useSettings from "@app/core/hooks/useSettings"
import { useLive2DDownloadStore } from "@app/core/stores/useLive2DDownloadStore"
import { useLive2DSourceStore } from "@app/core/stores/useLive2DSourceStore"
import { formatCacheTime } from "@app/core/utils/live2dCache"
import { buildLive2DModelsCacheKey, isRemoteLive2DModelInfoList, normalizeRemoteLive2DModels } from "@app/core/utils/live2dRemoteListing"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@shadcn/ui/dialog"
import { Input } from "@shadcn/ui/input"
import { Label } from "@shadcn/ui/label"
import { ScrollArea } from "@shadcn/ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@shadcn/ui/select"

import Live2DSourceManagerDialog from "./Live2DSourceManagerDialog.vue"

const props = defineProps<{
  /** 已配置的 Live2D 资源根目录 */
  resourcePath: string
  /** 当前资源根目录中已扫描到的模型相对目录标识 */
  installedModels: string[]
}>()

const emit = defineEmits<{
  /** 已删除本地模型目录，通知父组件重新扫描 */
  deleted: [modelPath: string]
}>()

const open = defineModel<boolean>("open", { default: false })
const adapter = getLive2DAdapter()
const settings = useSettings()
const sourceStore = useLive2DSourceStore()
const downloadStore = useLive2DDownloadStore()
/** 是否支持修改资源文件夹（Android 固定使用应用私有目录） */
const canPickDirectory = adapter.canPickDirectory

const searchQuery = ref("")
const selectedModel = ref("")
const startError = ref("")
const startingJob = ref(false)
const deletingPath = ref("")
const pickingResourcePath = ref(false)
const sourceManagerOpen = ref(false)

const getErrorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))
const normalizedRoot = computed(() => props.resourcePath.trim())
const currentSource = computed<Live2DSource | null>(() => sourceStore.selectedSource)

const selectedSourceId = computed({
  get: () => sourceStore.selectedSourceId || "",
  set: (value: string) => sourceStore.selectSource(value),
})

const toSourceRef = (source: Live2DSource) => ({
  owner: source.owner,
  repo: source.repo,
  repoName: source.repoName,
  branch: source.branch,
  rolesPath: source.rolesPath,
})

/** 远程角色列表缓存：默认读本地缓存不请求，仅点击刷新才请求并覆盖（缓存 1 天） */
const {
  data: remoteListingData,
  loading: loadingRemote,
  error: remoteError,
  fetchedAt: remoteListingFetchedAt,
  stale: remoteListingStale,
  fromCache: remoteListingFromCache,
  refresh: refreshRemoteListing,
  reloadCache: reloadRemoteListingCache,
} = useGithubListingCache<RemoteLive2DModelInfo[]>({
  cacheKey: () => {
    const source = currentSource.value
    return source && open.value ? buildLive2DModelsCacheKey(source) : ""
  },
  validate: isRemoteLive2DModelInfoList,
  fetcher: async () => {
    const source = currentSource.value
    if (!source) throw new Error("尚未选择下载源")
    const result = await adapter.inspectRemoteModels(toSourceRef(source))
    if (!isRemoteLive2DModelInfoList(result)) {
      throw new Error("远程模型列表响应格式无效，请刷新重试或重新启动应用")
    }
    return normalizeRemoteLive2DModels(result)
  },
})

const remoteModels = computed<readonly RemoteLive2DModelInfo[]>(() => remoteListingData.value ?? [])

const installedSet = computed(() => new Set(props.installedModels))

const activeDownloadPathSet = computed(() => {
  const paths = new Set<string>()
  for (const job of downloadStore.jobList) {
    if (job.status === "running" || job.status === "interrupted" || job.status === "committing") {
      paths.add(job.modelPath)
    }
  }
  return paths
})

const selectedModelPath = computed(() => (currentSource.value && selectedModel.value ? `${currentSource.value.repoName}/${selectedModel.value}` : ""))

const filteredModels = computed(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  if (!keyword) return remoteModels.value
  return remoteModels.value.filter((model) => model.name.toLowerCase().includes(keyword))
})

const getUnsupportedLabel = (model: RemoteLive2DModelInfo) => (model.kind === "spine" ? "Spine 暂不支持" : "非 Live2D 模型")

const targetPath = computed(() => {
  if (!selectedModelPath.value || !normalizedRoot.value) return ""
  const root = normalizedRoot.value.replace(/[\\/]+$/, "")
  return `${root}/${selectedModelPath.value}`
})

const modelPathFor = (modelName: string) => (currentSource.value ? `${currentSource.value.repoName}/${modelName}` : modelName)

/**
 * 已安装模型在本地扫描结果中的相对目录标识（兼容旧的 `<role>` 布局）
 * @param modelName 远程角色目录名
 * @returns 已安装时的相对目录标识；未安装返回空字符串
 */
const installedPathFor = (modelName: string) => {
  const namespaced = modelPathFor(modelName)
  if (installedSet.value.has(namespaced)) return namespaced
  return installedSet.value.has(modelName) ? modelName : ""
}

const encodePathSegments = (value: string) => value.split("/").filter(Boolean).map(encodeURIComponent).join("/")

/** 当前下载源对应的 GitHub 仓库页面地址 */
const githubSourceUrl = computed(() => {
  const source = currentSource.value
  if (!source) return ""
  const base = `https://github.com/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}`
  const branch = encodePathSegments(source.branch)
  if (!branch) return base
  const rolesPath = encodePathSegments(source.rolesPath)
  return rolesPath ? `${base}/tree/${branch}/${rolesPath}` : `${base}/tree/${branch}`
})

const openGithubSource = async () => {
  const url = githubSourceUrl.value
  if (!url) return
  try {
    await openUrl(url)
  } catch (error) {
    const message = getErrorMessage(error)
    toast.error(message)
    console.error("打开 GitHub 页面失败:", error)
  }
}

const resetSelectionFeedback = () => {
  startError.value = ""
}

const hasSupportedModel = (models: readonly RemoteLive2DModelInfo[], name: string) => models.some((model) => model.name === name && model.supported)

const refreshRemoteModels = () => {
  if (!currentSource.value || loadingRemote.value) return
  void refreshRemoteListing()
}

const selectModel = (model: RemoteLive2DModelInfo) => {
  if (!model.supported) return
  selectedModel.value = model.name
}

const configureResourcePath = async () => {
  if (pickingResourcePath.value) return
  if (!adapter.supported || !adapter.canPickDirectory) {
    toast.error("当前平台不支持修改 Live2D 资源文件夹")
    return
  }
  pickingResourcePath.value = true
  try {
    const directory = await adapter.pickDirectory()
    if (!directory) return
    settings.setValue("live2d.resourcePath", directory)
    toast.success("已设置下载路径")
  } catch (error) {
    const message = getErrorMessage(error)
    toast.error(message)
    console.error("选择 Live2D 下载路径失败:", error)
  } finally {
    pickingResourcePath.value = false
  }
}

/**
 * 开始下载指定模型（点击角色卡片右侧下载按钮触发）
 * @param targetModel 要下载的远程模型名，默认取当前选中项
 */
const handleStartDownload = async (targetModel = selectedModel.value) => {
  const source = currentSource.value
  const modelInfo = remoteModels.value.find((model) => model.name === targetModel) ?? null
  if (!source || !targetModel || !normalizedRoot.value || !modelInfo?.supported || loadingRemote.value || startingJob.value) return
  if (installedPathFor(targetModel)) return
  if (selectedModel.value !== targetModel) selectedModel.value = targetModel
  startingJob.value = true
  startError.value = ""
  try {
    await downloadStore.startJob({
      root: normalizedRoot.value,
      source: toSourceRef(source),
      modelName: targetModel,
      overwrite: true,
    })
  } catch (error) {
    const message = getErrorMessage(error)
    startError.value = message
    toast.error(message)
    console.error("启动 Live2D 后台下载任务失败:", error)
  } finally {
    startingJob.value = false
  }
}

/**
 * 删除本地已下载的模型目录
 * @param modelName 远程角色目录名
 */
const handleDeleteModel = async (modelName: string) => {
  const source = currentSource.value
  const modelPath = installedPathFor(modelName)
  if (!source || !normalizedRoot.value || !modelPath || deletingPath.value || activeDownloadPathSet.value.has(modelPath)) return
  deletingPath.value = modelPath
  try {
    await adapter.deleteModel(normalizedRoot.value, modelPath)
    if (selectedModel.value === modelName) selectedModel.value = ""
    toast.success(`已删除模型 ${modelName}`)
    emit("deleted", modelPath)
  } catch (error) {
    const message = getErrorMessage(error)
    toast.error(message)
    console.error("删除本地 Live2D 模型失败:", error)
  } finally {
    deletingPath.value = ""
  }
}

const resetRemoteState = () => {
  selectedModel.value = ""
  searchQuery.value = ""
  resetSelectionFeedback()
}

watch(remoteModels, (models) => {
  if (!hasSupportedModel(models, selectedModel.value)) selectedModel.value = ""
})

watch(open, (visible) => {
  if (!visible) {
    sourceManagerOpen.value = false
    return
  }
  if (!currentSource.value) {
    resetRemoteState()
    return
  }
  reloadRemoteListingCache()
})

watch(
  () => sourceStore.selectedSourceId,
  () => {
    resetRemoteState()
  }
)

watch(selectedModel, resetSelectionFeedback)

onBeforeUnmount(() => {
  // 卸载时不再需要手动取消请求，缓存 hook 会在作用域销毁时忽略过期响应
})
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="border-border/60 bg-card/95 max-h-[88vh] gap-0 overflow-hidden p-0 shadow-[0_28px_90px_-36px_rgba(99,102,241,0.75)] backdrop-blur-2xl sm:max-w-[660px]"
      @pointer-down-outside.prevent
    >
      <div class="border-border/60 from-primary/15 via-card/90 to-card/95 relative border-b bg-gradient-to-br px-5 py-4">
        <div class="flex items-start gap-3 text-left">
          <div class="bg-primary/15 text-primary ring-primary/25 flex size-10 shrink-0 items-center justify-center rounded-xl ring-1">
            <Settings2 class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <DialogHeader class="gap-1">
              <DialogTitle class="text-base font-semibold tracking-tight">管理 Live2D 模型</DialogTitle>
              <DialogDescription class="text-muted-foreground text-xs leading-relaxed">
                {{
                  canPickDirectory
                    ? "从自定义的 GitHub 下载源选择角色 live2d 文件下载，如下载失败可自行下载并导入。"
                    : "从自定义的 GitHub 下载源选择角色 live2d 文件下载，模型会保存到应用私有存储目录。"
                }}
              </DialogDescription>
            </DialogHeader>
          </div>
        </div>
      </div>

      <div class="flex max-h-[64vh] flex-col gap-3 overflow-y-auto px-5 py-4">
        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <Label class="text-xs font-medium">下载源</Label>
            <div class="flex items-center gap-1">
              <Button
                v-if="canPickDirectory"
                variant="ghost"
                size="sm"
                class="text-muted-foreground hover:text-foreground"
                :disabled="pickingResourcePath || !adapter.supported"
                :title="normalizedRoot ? `当前下载路径：${normalizedRoot}` : '选择 Live2D 下载路径'"
                @click="configureResourcePath"
              >
                <Loader v-if="pickingResourcePath" class="size-3.5 animate-spin" />
                <FolderOpen v-else class="size-3.5" />
                {{ pickingResourcePath ? "选择中..." : "资源路径" }}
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
                <SelectTrigger class="w-full" aria-label="选择下载源">
                  <SelectValue
                    :placeholder="sourceStore.sources.length ? '请选择下载源' : '尚未配置下载源，请先添加 GitHub 仓库并选择 live2d 父级文件夹'"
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
            <Button
              variant="outline"
              size="sm"
              class="shrink-0"
              :disabled="!currentSource"
              :title="githubSourceUrl ? `在浏览器中打开：${githubSourceUrl}` : '请先选择下载源'"
              :aria-label="githubSourceUrl ? `在浏览器中打开 ${githubSourceUrl}` : '在浏览器中打开 GitHub 页面'"
              @click="openGithubSource"
            >
              <ExternalLink class="size-3.5" />
              打开 GitHub
            </Button>
          </div>
          <p v-if="!normalizedRoot" class="text-[11px] text-amber-500">
            {{ canPickDirectory ? "尚未设置下载路径，请点击上方“资源路径”选择本地资源文件夹。" : "下载路径尚未就绪，请稍后重试或重新打开模型管理。" }}
          </p>
        </div>

        <div class="border-border/50 border-t" />

        <div class="flex items-center gap-2">
          <div class="relative min-w-0 flex-1">
            <Search class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
            <Input v-model="searchQuery" class="pl-8" placeholder="搜索角色目录名…" aria-label="搜索远程 Live2D 角色" :disabled="!currentSource" />
          </div>
          <Button variant="outline" size="sm" :disabled="!currentSource || loadingRemote" @click="refreshRemoteModels">
            <RefreshCcw class="size-3.5" :class="{ 'animate-spin': loadingRemote }" />
            刷新列表
          </Button>
        </div>

        <!-- <p class="text-muted-foreground text-[11px] leading-relaxed">
          列表会预检查角色目录内的文件结构，Spine 等非 Live2D 资源会标记为暂不支持且不可选择。
        </p> -->
        <div class="text-muted-foreground flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
          <span class="flex items-center gap-2">
            <span>共 {{ remoteModels.length }} 个远程角色目录</span>
            <span v-if="searchQuery.trim()">匹配 {{ filteredModels.length }} 个</span>
          </span>
          <span v-if="remoteListingFetchedAt" class="flex items-center gap-1">
            <span>列表缓存于 {{ formatCacheTime(remoteListingFetchedAt) }}</span>
            <Badge v-if="remoteListingStale" variant="outline" class="h-4 px-1 text-[9px]">已过期，可刷新</Badge>
            <Badge v-else-if="remoteListingFromCache" variant="secondary" class="h-4 px-1 text-[9px]">缓存</Badge>
          </span>
          <span v-else-if="currentSource && !loadingRemote && !remoteError">尚未缓存远程列表，点击「刷新列表」获取</span>
        </div>

        <div
          v-if="loadingRemote && !remoteModels.length"
          class="border-border/60 bg-background/30 flex h-56 flex-col items-center justify-center gap-2 rounded-xl border"
        >
          <Loader class="text-primary size-5 animate-spin" />
          <span class="text-muted-foreground text-xs">正在读取远程角色列表…</span>
        </div>

        <Alert v-else-if="remoteError && !remoteModels.length" variant="destructive" class="bg-background/40">
          <CircleAlert />
          <AlertTitle class="text-xs">获取远程角色列表失败</AlertTitle>
          <AlertDescription class="flex flex-col gap-2 text-[11px] leading-relaxed">
            <p class="break-words">{{ remoteError }}</p>
            <Button variant="outline" size="sm" class="w-fit" :disabled="loadingRemote" @click="refreshRemoteModels">
              <RefreshCcw class="size-3.5" />
              重新加载
            </Button>
          </AlertDescription>
        </Alert>

        <Alert v-if="remoteError && remoteModels.length" variant="destructive" class="bg-background/40">
          <CircleAlert />
          <AlertTitle class="text-xs">刷新远程角色列表失败，当前显示上次结果</AlertTitle>
          <AlertDescription class="flex flex-col gap-2 text-[11px] leading-relaxed">
            <p class="break-words">{{ remoteError }}</p>
            <Button variant="outline" size="sm" class="w-fit" :disabled="loadingRemote" @click="refreshRemoteModels">
              <RefreshCcw class="size-3.5" />
              重新加载
            </Button>
          </AlertDescription>
        </Alert>

        <div
          v-if="currentSource && !loadingRemote && !remoteError && !remoteModels.length"
          class="border-border/60 bg-background/30 flex h-56 flex-col items-center justify-center gap-2 rounded-xl border px-4 text-center"
        >
          <FolderOpen class="text-muted-foreground size-6" />
          <template v-if="!remoteListingFetchedAt">
            <p class="text-sm font-medium">尚未缓存远程角色列表</p>
            <p class="text-muted-foreground text-xs leading-relaxed">默认不请求 GitHub；点击「刷新列表」获取仓库角色目录（结果缓存 1 天）。</p>
          </template>
          <p v-else class="text-sm font-medium">当前父级文件夹下没有可下载的角色目录</p>
          <Button variant="outline" size="sm" :disabled="loadingRemote" @click="refreshRemoteModels">
            <RefreshCcw class="size-3.5" :class="{ 'animate-spin': loadingRemote }" />
            {{ remoteListingFetchedAt ? "重新加载" : "刷新列表" }}
          </Button>
        </div>

        <div
          v-else-if="remoteModels.length && !filteredModels.length"
          class="border-border/60 bg-background/30 flex h-48 flex-col items-center justify-center gap-2 rounded-xl border text-center"
        >
          <Search class="text-muted-foreground size-5" />
          <p class="text-muted-foreground text-xs">没有匹配“{{ searchQuery.trim() }}”的角色目录</p>
          <Button variant="ghost" size="sm" @click="searchQuery = ''">清除搜索</Button>
        </div>

        <ScrollArea v-else-if="filteredModels.length" class="border-border/60 bg-background/30 h-60 rounded-xl border p-1.5">
          <div class="flex flex-col gap-1 pr-2" role="listbox" aria-label="可下载的远程 Live2D 角色">
            <div
              v-for="model in filteredModels"
              :key="model.name"
              role="option"
              :aria-selected="selectedModel === model.name"
              :aria-disabled="!model.supported || undefined"
              class="text-foreground bg-card/40 hover:border-border hover:bg-muted/50 flex w-full items-center justify-between gap-2 rounded-lg border border-transparent px-3 py-2 text-left transition-all"
              :class="{
                'border-primary/60 bg-primary/10 shadow-[0_0_20px_-12px_var(--color-primary)]': selectedModel === model.name,
                'opacity-70': !model.supported,
              }"
            >
              <button
                type="button"
                class="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                :class="model.supported ? 'cursor-pointer' : 'cursor-not-allowed'"
                :disabled="!model.supported"
                @click="selectModel(model)"
              >
                <span class="flex min-w-0 items-center gap-2">
                  <span
                    class="flex size-6 shrink-0 items-center justify-center rounded-md"
                    :class="selectedModel === model.name ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'"
                  >
                    <FolderOpen class="size-3.5" />
                  </span>
                  <span class="min-w-0">
                    <span class="block truncate font-mono text-xs">{{ model.name }}</span>
                    <span v-if="currentSource" class="text-muted-foreground block truncate font-mono text-[10px]">
                      {{ currentSource.repoName }}/{{ model.name }}
                    </span>
                  </span>
                </span>
                <span class="flex shrink-0 items-center gap-1.5">
                  <Badge v-if="!model.supported" variant="destructive" class="h-5 shrink-0 gap-1 px-1.5 text-[10px]">
                    <TriangleAlert class="size-3" />
                    {{ getUnsupportedLabel(model) }}
                  </Badge>
                  <Badge v-if="activeDownloadPathSet.has(modelPathFor(model.name))" variant="default" class="h-5 px-1.5 text-[10px]"> 下载中 </Badge>
                </span>
              </button>
              <Button
                v-if="!installedPathFor(model.name)"
                size="icon-sm"
                class="shrink-0 bg-emerald-500 text-white hover:bg-emerald-600"
                :disabled="!model.supported || loadingRemote || startingJob"
                :aria-label="`下载 ${model.name}`"
                :title="model.supported ? `下载 ${model.name}` : getUnsupportedLabel(model)"
                @click="handleStartDownload(model.name)"
              >
                <Loader v-if="startingJob && selectedModel === model.name" class="size-3.5 animate-spin" />
                <Download v-else class="size-3.5" />
              </Button>
              <Button
                v-else
                size="icon-sm"
                class="bg-destructive hover:bg-destructive/90 shrink-0 text-white"
                :disabled="deletingPath === installedPathFor(model.name) || activeDownloadPathSet.has(installedPathFor(model.name))"
                :aria-label="`删除本地模型 ${model.name}`"
                :title="activeDownloadPathSet.has(installedPathFor(model.name)) ? '模型正在下载，暂不可删除' : `删除本地模型 ${model.name}`"
                @click="handleDeleteModel(model.name)"
              >
                <Loader v-if="deletingPath === installedPathFor(model.name)" class="size-3.5 animate-spin" />
                <Trash2 v-else class="size-3.5" />
              </Button>
            </div>
          </div>
        </ScrollArea>

        <div v-if="selectedModel && currentSource" class="border-border/60 bg-muted/20 flex flex-col gap-3 rounded-xl border p-3 text-left">
          <div class="flex items-start gap-2">
            <Download class="text-primary mt-0.5 size-3.5 shrink-0" />
            <div class="min-w-0 flex-1">
              <p class="text-muted-foreground text-[11px]">{{ canPickDirectory ? "保存到资源目录" : "保存到应用私有存储目录" }}</p>
              <p class="truncate font-mono text-xs" :title="targetPath">{{ targetPath }}</p>
            </div>
          </div>
        </div>

        <Alert v-if="startError" variant="destructive" class="bg-destructive/5">
          <CircleAlert />
          <AlertTitle class="text-xs">创建下载任务失败</AlertTitle>
          <AlertDescription class="text-[11px] leading-relaxed break-words">{{ startError }}</AlertDescription>
        </Alert>
      </div>

      <DialogFooter class="border-border/60 bg-card/80 border-t px-5 py-3">
        <Button variant="outline" size="sm" @click="open = false">关闭</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <Live2DSourceManagerDialog v-model:open="sourceManagerOpen" />
</template>
