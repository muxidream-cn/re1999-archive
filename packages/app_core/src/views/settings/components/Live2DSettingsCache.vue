<script setup lang="ts">
import { CircleAlert, Loader, RefreshCcw, Trash2 } from "@lucide/vue"
import { toast } from "vue-sonner"

import { getLive2DAdapter, type Live2DCacheUsage } from "@app/core/adapters/live2d"
import useWebLive2DLocalLibrary from "@app/core/hooks/useWebLive2DLocalLibrary"
import { useLive2DSourceStore } from "@app/core/stores/useLive2DSourceStore"
import { WEB_LOCAL_LIVE2D_ROOT, formatStorageBytes } from "@app/core/utils/live2dCache"
import { buildGithubSourceRoot } from "@app/core/utils/live2dSource"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Button } from "@shadcn/ui/button"

const adapter = getLive2DAdapter()
const sourceStore = useLive2DSourceStore()

const {
  models: localModels,
  loadingModels,
  usage: localUsage,
  loadingUsage: loadingLocalUsage,
  importing,
  reloading,
  clearing: clearingLocal,
  deletingModel,
  actionError: localActionError,
  refresh: refreshLocal,
  clearLocalCache,
} = useWebLive2DLocalLibrary()

const localClearConfirm = ref(false)
const hasLocalCache = computed(() => localModels.value.length > 0 || (localUsage.value?.bytes ?? 0) > 0)
const localBusy = computed(() => importing.value || reloading.value || clearingLocal.value)

const handleClearLocalCache = async () => {
  await clearLocalCache()
  localClearConfirm.value = false
}

const currentSource = computed(() => sourceStore.selectedSource)
const sourceRoot = computed(() => (currentSource.value ? buildGithubSourceRoot(currentSource.value) : ""))

const cacheUsage = shallowRef<readonly Live2DCacheUsage[]>([])
const loadingUsage = ref(false)
const clearingRemote = ref(false)
const remoteClearConfirm = ref(false)
const remoteActionError = ref("")
let usageSeed = 0

/** 统计所有远程模型源与本地库的浏览器存储占用 */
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

const currentUsage = computed<Live2DCacheUsage | null>(() => cacheUsage.value.find((entry) => entry.root === sourceRoot.value) ?? null)
const hasRemoteCache = computed(() => (currentUsage.value?.bytes ?? 0) > 0)
const totalRemoteBytes = computed(() =>
  cacheUsage.value.filter((entry) => entry.root !== WEB_LOCAL_LIVE2D_ROOT).reduce((sum, entry) => sum + entry.bytes, 0)
)

const handleClearRemoteCache = async () => {
  const source = currentSource.value
  if (!source || clearingRemote.value) return
  clearingRemote.value = true
  remoteActionError.value = ""
  try {
    await adapter.clearSourceCache?.(source)
    remoteClearConfirm.value = false
    await loadCacheUsage()
    toast.success(`已清除模型源缓存 ${source.owner}/${source.repo}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : "清除模型源缓存失败"
    remoteActionError.value = message
    toast.error(message)
    console.error("清除模型源缓存失败:", error)
  } finally {
    clearingRemote.value = false
  }
}

watch(
  () => sourceStore.selectedSourceId,
  () => {
    remoteClearConfirm.value = false
    remoteActionError.value = ""
  }
)

onMounted(() => {
  void loadCacheUsage()
})
</script>

<template>
  <div class="flex flex-col gap-3 py-4 text-left">
    <div class="border-border/60 bg-muted/20 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5">
      <div class="min-w-0 flex-1">
        <p class="text-muted-foreground text-[11px]">本地库占用</p>
        <p class="font-mono text-xs">
          {{ formatStorageBytes(localUsage?.bytes ?? 0) }}
          <span class="text-muted-foreground"> · {{ localUsage?.files ?? 0 }} 个文件</span>
        </p>
      </div>
      <div class="flex shrink-0 flex-wrap items-center justify-end gap-1">
        <Button
          variant="ghost"
          size="icon-sm"
          title="重新统计本地库占用"
          aria-label="重新统计本地库占用"
          :disabled="loadingLocalUsage || clearingLocal"
          @click="refreshLocal"
        >
          <RefreshCcw class="size-3.5" :class="{ 'animate-spin': loadingLocalUsage || loadingModels }" />
        </Button>
        <template v-if="!localClearConfirm">
          <Button
            variant="outline"
            size="sm"
            class="text-destructive hover:text-destructive"
            title="清除浏览器本地模型库缓存与导入来源记录"
            :disabled="!hasLocalCache || localBusy || Boolean(deletingModel)"
            @click="localClearConfirm = true"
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
            :disabled="clearingLocal"
            @click="handleClearLocalCache"
          >
            <Loader v-if="clearingLocal" class="size-3.5 animate-spin" />
            <Trash2 v-else class="size-3.5" />
            {{ clearingLocal ? "清除中..." : "确认清除" }}
          </Button>
          <Button variant="ghost" size="sm" :disabled="clearingLocal" @click="localClearConfirm = false">取消</Button>
        </template>
      </div>
    </div>

    <Alert v-if="localActionError" variant="destructive" class="bg-destructive/5">
      <CircleAlert />
      <AlertTitle class="text-xs">操作失败</AlertTitle>
      <AlertDescription class="text-[11px] leading-relaxed break-words">{{ localActionError }}</AlertDescription>
    </Alert>

    <div class="border-border/60 bg-muted/20 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5">
      <div class="min-w-0 flex-1">
        <p class="text-muted-foreground text-[11px]">Github 模型占用（当前源 / 全部源）</p>
        <p class="font-mono text-xs">
          {{ formatStorageBytes(currentUsage?.bytes ?? 0) }}
          <span class="text-muted-foreground"> / 共 {{ formatStorageBytes(totalRemoteBytes) }}</span>
        </p>
        <p v-if="currentSource" class="text-muted-foreground mt-1 truncate font-mono text-[11px]">
          {{ currentSource.owner }}/{{ currentSource.repo }}@{{ currentSource.branch }}
        </p>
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
        <template v-if="!remoteClearConfirm">
          <Button
            variant="outline"
            size="sm"
            class="text-destructive hover:text-destructive"
            :disabled="!currentSource || !hasRemoteCache || clearingRemote"
            title="清除当前模型源在本地下载的模型缓存（不影响远程列表缓存）"
            @click="remoteClearConfirm = true"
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
            :disabled="clearingRemote"
            @click="handleClearRemoteCache"
          >
            <Loader v-if="clearingRemote" class="size-3.5 animate-spin" />
            <Trash2 v-else class="size-3.5" />
            {{ clearingRemote ? "清除中..." : "确认清除" }}
          </Button>
          <Button variant="ghost" size="sm" :disabled="clearingRemote" @click="remoteClearConfirm = false">取消</Button>
        </template>
      </div>
    </div>

    <Alert v-if="remoteActionError" variant="destructive" class="bg-destructive/5">
      <CircleAlert />
      <AlertTitle class="text-xs">操作失败</AlertTitle>
      <AlertDescription class="text-[11px] leading-relaxed break-words">{{ remoteActionError }}</AlertDescription>
    </Alert>
  </div>
</template>
