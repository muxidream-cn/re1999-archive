<script setup lang="ts">
import { Check, CircleAlert, Download, FolderOpen, Loader, RefreshCcw, Search, Settings2, TriangleAlert, X } from "@lucide/vue"
import { toast } from "vue-sonner"

import { getLive2DAdapter, type Live2DSource, type RemoteLive2DModelInfo } from "@app/core/adapters/live2d"
import useSettings from "@app/core/hooks/useSettings"
import { useLive2DDownloadStore } from "@app/core/stores/useLive2DDownloadStore"
import { useLive2DSourceStore } from "@app/core/stores/useLive2DSourceStore"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@shadcn/ui/dialog"
import { Input } from "@shadcn/ui/input"
import { Label } from "@shadcn/ui/label"
import { ScrollArea } from "@shadcn/ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@shadcn/ui/select"
import { Switch } from "@shadcn/ui/switch"

import Live2DSourceManagerDialog from "./Live2DSourceManagerDialog.vue"

const props = defineProps<{
  /** 已配置的 Live2D 资源根目录 */
  resourcePath: string
  /** 当前资源根目录中已扫描到的模型相对目录标识 */
  installedModels: string[]
}>()

const open = defineModel<boolean>("open", { default: false })
const adapter = getLive2DAdapter()
const settings = useSettings()
const sourceStore = useLive2DSourceStore()
const downloadStore = useLive2DDownloadStore()

const remoteModels = ref<RemoteLive2DModelInfo[]>([])
const loadingRemote = ref(false)
const remoteError = ref("")
const searchQuery = ref("")
const selectedModel = ref("")
const overwriteConfirmed = ref(false)
const runtimeConflict = ref(false)
const startError = ref("")
const startingJob = ref(false)
const pickingResourcePath = ref(false)
const sourceManagerOpen = ref(false)

const roleCache = new Map<string, RemoteLive2DModelInfo[]>()
let listRequestId = 0

const ROLE_CACHE_VERSION = "inspect-v2"
const roleCacheKey = (sourceId: string) => `${ROLE_CACHE_VERSION}:${sourceId}`

const isRemoteModelInfo = (value: unknown): value is RemoteLive2DModelInfo => {
  if (!value || typeof value !== "object") return false
  const model = value as Partial<RemoteLive2DModelInfo>
  return (
    typeof model.name === "string" &&
    typeof model.supported === "boolean" &&
    (model.kind === "live2d" || model.kind === "spine" || model.kind === "unknown")
  )
}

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

const selectedInstalled = computed(() => Boolean(selectedModelPath.value) && installedSet.value.has(selectedModelPath.value))

const selectedModelInfo = computed(() => remoteModels.value.find((model) => model.name === selectedModel.value) ?? null)
const selectedSupported = computed(() => Boolean(selectedModelInfo.value?.supported))

const requiresOverwrite = computed(() => selectedInstalled.value || runtimeConflict.value)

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

const downloadDisabled = computed(
  () =>
    !selectedModel.value ||
    !selectedSupported.value ||
    !currentSource.value ||
    !normalizedRoot.value ||
    loadingRemote.value ||
    startingJob.value ||
    (requiresOverwrite.value && !overwriteConfirmed.value)
)

const downloadButtonLabel = computed(() => {
  if (startingJob.value) return "正在创建后台任务…"
  if (requiresOverwrite.value) return "覆盖并开始下载"
  return "下载"
})

const modelPathFor = (modelName: string) => (currentSource.value ? `${currentSource.value.repoName}/${modelName}` : modelName)

const resetSelectionFeedback = () => {
  overwriteConfirmed.value = false
  runtimeConflict.value = false
  startError.value = ""
}

const hasSupportedModel = (models: RemoteLive2DModelInfo[], name: string) => models.some((model) => model.name === name && model.supported)

const loadRemoteModels = async (force = false) => {
  const source = currentSource.value
  if (!source || loadingRemote.value) return
  if (!force) {
    const cached = roleCache.get(roleCacheKey(source.id))
    if (cached && cached.every(isRemoteModelInfo)) {
      remoteModels.value = cached
      remoteError.value = ""
      if (!hasSupportedModel(cached, selectedModel.value)) selectedModel.value = ""
      return
    }
    if (cached) roleCache.delete(roleCacheKey(source.id))
  }
  const requestId = ++listRequestId
  loadingRemote.value = true
  remoteError.value = ""
  try {
    const result = await adapter.inspectRemoteModels(toSourceRef(source))
    if (requestId !== listRequestId) return
    if (!Array.isArray(result) || result.some((model) => !isRemoteModelInfo(model))) {
      throw new Error("远程模型列表响应格式无效，请刷新重试或重新启动应用")
    }
    const normalized = [...new Map(result.map((model) => [model.name, model])).values()].sort((left, right) => left.name.localeCompare(right.name))
    roleCache.set(roleCacheKey(source.id), normalized)
    remoteModels.value = normalized
    if (!hasSupportedModel(normalized, selectedModel.value)) selectedModel.value = ""
  } catch (error) {
    if (requestId !== listRequestId) return
    remoteError.value = getErrorMessage(error)
    console.error("获取远程 Live2D 角色列表失败:", error)
  } finally {
    if (requestId === listRequestId) loadingRemote.value = false
  }
}

const refreshRemoteModels = () => {
  const source = currentSource.value
  if (source) roleCache.delete(roleCacheKey(source.id))
  void loadRemoteModels(true)
}

const selectModel = (model: RemoteLive2DModelInfo) => {
  if (!model.supported) return
  selectedModel.value = model.name
}

const configureResourcePath = async () => {
  if (pickingResourcePath.value) return
  if (!adapter.supported) {
    toast.error("当前平台暂不支持选择本地文件夹")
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

const handleStartDownload = async () => {
  const source = currentSource.value
  if (downloadDisabled.value || !source || !selectedModel.value) return
  const modelName = selectedModel.value
  const overwrite = requiresOverwrite.value && overwriteConfirmed.value
  startingJob.value = true
  startError.value = ""
  try {
    await downloadStore.startJob({
      root: normalizedRoot.value,
      source: toSourceRef(source),
      modelName,
      overwrite,
    })
    overwriteConfirmed.value = false
    runtimeConflict.value = false
  } catch (error) {
    const message = getErrorMessage(error)
    startError.value = message
    if (/已存在|确认.*覆盖/.test(message)) runtimeConflict.value = true
    toast.error(message)
    console.error("启动 Live2D 后台下载任务失败:", error)
  } finally {
    startingJob.value = false
  }
}

const resetRemoteState = () => {
  selectedModel.value = ""
  searchQuery.value = ""
  resetSelectionFeedback()
  listRequestId += 1
  loadingRemote.value = false
  remoteModels.value = []
  remoteError.value = ""
}

watch(open, (visible) => {
  if (!visible) {
    sourceManagerOpen.value = false
    return
  }
  if (!currentSource.value) {
    resetRemoteState()
    return
  }
  void loadRemoteModels()
})

watch(
  () => sourceStore.selectedSourceId,
  () => {
    resetRemoteState()
    if (open.value && currentSource.value) void loadRemoteModels()
  }
)

watch(selectedModel, resetSelectionFeedback)

onBeforeUnmount(() => {
  listRequestId += 1
})
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      :show-close-button="false"
      class="border-border/60 bg-card/95 max-h-[88vh] gap-0 overflow-hidden p-0 shadow-[0_28px_90px_-36px_rgba(99,102,241,0.75)] backdrop-blur-2xl sm:max-w-[660px]"
    >
      <div class="border-border/60 from-primary/15 via-card/90 to-card/95 relative border-b bg-gradient-to-br px-5 py-4">
        <div class="flex items-start gap-3 text-left">
          <div class="bg-primary/15 text-primary ring-primary/25 flex size-10 shrink-0 items-center justify-center rounded-xl ring-1">
            <Download class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <DialogHeader class="gap-1">
              <DialogTitle class="text-base font-semibold tracking-tight">下载 Live2D 模型</DialogTitle>
              <DialogDescription class="text-muted-foreground text-xs leading-relaxed">
                从已保存的 GitHub 下载源选择角色；下载在后台并行执行，不会阻塞当前选择界面。
              </DialogDescription>
            </DialogHeader>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="关闭下载弹窗" @click="open = false">
            <X />
          </Button>
        </div>
      </div>

      <div class="flex max-h-[64vh] flex-col gap-3 overflow-y-auto px-5 py-4">
        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <Label class="text-xs font-medium">下载源</Label>
            <div class="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                class="text-muted-foreground hover:text-foreground"
                :disabled="pickingResourcePath || !adapter.supported"
                :title="normalizedRoot ? `当前下载路径：${normalizedRoot}` : '选择 Live2D 下载路径'"
                @click="configureResourcePath"
              >
                <Loader v-if="pickingResourcePath" class="size-3.5 animate-spin" />
                <FolderOpen v-else class="size-3.5" />
                {{ pickingResourcePath ? "选择中..." : "下载路径" }}
              </Button>
              <Button variant="ghost" size="sm" class="text-muted-foreground hover:text-foreground" @click="sourceManagerOpen = true">
                <Settings2 class="size-3.5" />
                管理下载源
              </Button>
            </div>
          </div>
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
          <p v-if="!normalizedRoot" class="text-[11px] text-amber-500">尚未设置下载路径，请点击上方“下载路径”选择本地资源文件夹。</p>
          <!-- <div
            v-if="currentSource"
            class="border-border/50 bg-muted/20 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 font-mono text-[11px]"
          >
            <span class="text-muted-foreground inline-flex items-center gap-1">
              <GitBranch class="size-3" />
              {{ currentSource.branch }}
            </span>
            <span class="text-muted-foreground inline-flex min-w-0 items-center gap-1">
              <FolderOpen class="size-3 shrink-0" />
              角色父级：
              <span class="text-foreground break-all">{{ currentSource.rolesPath }}</span>
            </span>
          </div> -->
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

        <p class="text-muted-foreground text-[11px] leading-relaxed">
          列表会预检查角色目录内的文件结构，Spine 等非 Live2D 资源会标记为暂不支持且不可选择。
        </p>
        <div class="text-muted-foreground flex items-center justify-between text-[11px]">
          <span>共 {{ remoteModels.length }} 个远程角色目录</span>
          <span v-if="searchQuery.trim()">匹配 {{ filteredModels.length }} 个</span>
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
          class="border-border/60 bg-background/30 flex h-56 flex-col items-center justify-center gap-2 rounded-xl border text-center"
        >
          <FolderOpen class="text-muted-foreground size-6" />
          <p class="text-sm font-medium">当前父级文件夹下没有可下载的角色目录</p>
          <Button variant="outline" size="sm" @click="refreshRemoteModels">
            <RefreshCcw class="size-3.5" />
            重新加载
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
            <button
              v-for="model in filteredModels"
              :key="model.name"
              type="button"
              role="option"
              :aria-selected="selectedModel === model.name"
              :aria-disabled="!model.supported || undefined"
              :disabled="!model.supported"
              class="text-foreground bg-card/40 hover:border-border hover:bg-muted/50 flex w-full items-center justify-between gap-2 rounded-lg border border-transparent px-3 py-2 text-left transition-all"
              :class="{
                'border-primary/60 bg-primary/10 shadow-[0_0_20px_-12px_var(--color-primary)]': selectedModel === model.name,
                'cursor-not-allowed opacity-70': !model.supported,
              }"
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
                <Badge v-if="installedSet.has(modelPathFor(model.name))" variant="secondary" class="h-5 px-1.5 text-[10px]"> 已安装 </Badge>
                <Check v-if="selectedModel === model.name" class="text-primary size-3.5" />
              </span>
            </button>
          </div>
        </ScrollArea>

        <div v-if="selectedModel && currentSource" class="border-border/60 bg-muted/20 flex flex-col gap-3 rounded-xl border p-3 text-left">
          <div class="flex items-start gap-2">
            <Download class="text-primary mt-0.5 size-3.5 shrink-0" />
            <div class="min-w-0 flex-1">
              <p class="text-muted-foreground text-[11px]">保存到资源目录</p>
              <p class="truncate font-mono text-xs" :title="targetPath">{{ targetPath }}</p>
            </div>
          </div>

          <Alert v-if="requiresOverwrite" variant="destructive" class="bg-destructive/5">
            <TriangleAlert />
            <AlertTitle class="text-xs">需确认覆盖同名文件</AlertTitle>
            <AlertDescription class="text-[11px] leading-relaxed">
              本机已存在该模型目标或目标文件。后台提交时将覆盖本次远程清单中的同名文件，不会删除其他本地文件。
            </AlertDescription>
          </Alert>

          <div v-if="requiresOverwrite" class="flex items-center gap-2">
            <Switch id="live2d-overwrite-confirm" v-model="overwriteConfirmed" />
            <Label for="live2d-overwrite-confirm" class="cursor-pointer text-xs">我已知晓并同意覆盖同名文件</Label>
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
        <Button size="sm" :disabled="downloadDisabled" @click="handleStartDownload">
          <Loader v-if="startingJob" class="size-3.5 animate-spin" />
          <Download v-else class="size-3.5" />
          {{ downloadButtonLabel }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <Live2DSourceManagerDialog v-model:open="sourceManagerOpen" />
</template>
