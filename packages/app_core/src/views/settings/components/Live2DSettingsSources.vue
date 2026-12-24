<script setup lang="ts">
import { ChevronRight } from "@lucide/vue"
import { toast } from "vue-sonner"

import { getLive2DAdapter } from "@app/core/adapters/live2d"
import useSettings from "@app/core/hooks/useSettings"
import { useLive2DSourceStore } from "@app/core/stores/useLive2DSourceStore"
import { openDefaultLive2DPet } from "@app/core/utils/live2dSettings"
import Live2DDownloadDialog from "@app/core/views/live2d/components/Live2DDownloadDialog.vue"
import Live2DWebLocalManagerDialog from "@app/core/views/live2d/components/Live2DWebLocalManagerDialog.vue"
import Live2DWebSourceManagerDialog from "@app/core/views/live2d/components/Live2DWebSourceManagerDialog.vue"
import Live2DSettingsCache from "@app/core/views/settings/components/Live2DSettingsCache.vue"
import SettingsSelectField from "@app/core/views/settings/components/SettingsSelectField.vue"
import { Label } from "@shadcn/ui/label"
import { Switch } from "@shadcn/ui/switch"

const settings = useSettings()
const adapter = getLive2DAdapter()
const sourceStore = useLive2DSourceStore()
const open = ref(false)
const localManagerOpen = ref(false)
const sourceManagerOpen = ref(false)

// 适配器在 bootstrap 时注册后不再变化，能力标记直接读取，无需响应式包装
const adapterSupported = adapter.supported
const canDownloadRemote = adapter.canDownloadRemote
const canUseDesktopPet = adapter.canUseDesktopPet
/** 浏览器资源模式：使用 IndexedDB 本地库（Web 端） */
const browserResourceMode = adapterSupported && adapter.storageMode === "indexeddb"
const resourcePath = computed(() => settings.getValue("live2d.resourcePath") ?? "")

const installedModels = ref<string[]>([])
const loadingModels = ref(false)
const loadError = ref("")
let loadSeed = 0

/** 扫描当前资源文件夹下已安装的本地模型 */
const loadInstalledModels = async () => {
  const root = resourcePath.value.trim()
  const seed = ++loadSeed
  loadError.value = ""
  if (!root || !adapterSupported || adapter.storageMode !== "filesystem") {
    installedModels.value = []
    loadingModels.value = false
    return
  }
  loadingModels.value = true
  try {
    const models = await adapter.listModels(root)
    if (seed !== loadSeed) return
    installedModels.value = models
  } catch (error) {
    if (seed !== loadSeed) return
    installedModels.value = []
    loadError.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (seed === loadSeed) loadingModels.value = false
  }
}

watch(resourcePath, () => void loadInstalledModels(), { immediate: true })

/** 默认桌宠模型：仅展示当前资源文件夹中已安装的模型 */
const defaultPetModel = computed({
  get: () => {
    const configured = settings.getValue("live2d.defaultPetModel")
    return configured && installedModels.value.includes(configured) ? configured : ""
  },
  set: (value: string) => settings.setValue("live2d.defaultPetModel", value),
})

/** 默认桌宠模型选项：来自当前资源文件夹中已安装的模型 */
const petModelOptions = computed(() => installedModels.value.map((model) => ({ label: model, value: model })))

/** 桌宠模式总开关：开启时立即打开默认桌宠，关闭时同步关闭正在运行的桌宠窗口 */
const petMode = computed({
  get: () => settings.getValue("live2d.petMode"),
  set: (value: boolean) => {
    settings.setValue("live2d.petMode", value)
    if (!value) {
      void adapter.closeDesktopPet().catch((error) => console.warn("关闭桌宠窗口失败:", error))
      return
    }
    void openDefaultLive2DPet().catch((error) => {
      const message = error instanceof Error ? error.message : String(error)
      toast.error(message)
      console.warn("打开默认桌宠失败:", error)
    })
  },
})

/** 是否随程序启动自动打开默认桌宠（受桌宠模式开关约束） */
const petAutoStart = computed({
  get: () => settings.getValue("live2d.petAutoStart"),
  set: (value: boolean) => settings.setValue("live2d.petAutoStart", value),
})

/** 默认桌宠模型行的状态提示 */
const modelHint = computed(() => {
  if (!canUseDesktopPet) return "当前平台暂不支持读取本地 Live2D 模型"
  if (!resourcePath.value.trim()) return "请先配置 Live2D 资源文件夹"
  if (loadingModels.value) return "正在扫描本地模型…"
  if (loadError.value) return loadError.value
  if (!installedModels.value.length) return "资源文件夹中未发现已安装的模型"
  return `Live2D 页面首次加载与桌宠开启时优先使用该模型，已安装 ${installedModels.value.length} 个`
})
</script>

<template>
  <div class="divide-y">
    <template v-if="browserResourceMode">
      <button
        type="button"
        class="hover:bg-muted/40 flex w-full items-center justify-between gap-6 py-4 text-left transition-colors"
        @click="localManagerOpen = true"
      >
        <span class="flex min-w-0 flex-1 flex-col gap-1 text-left">
          <span class="w-40 shrink-0 text-sm sm:w-56">本地 Live2D 模型</span>
          <span class="text-muted-foreground text-xs">导入本地模型文件夹、删除已导入模型</span>
        </span>
        <ChevronRight class="text-muted-foreground size-4 shrink-0" />
      </button>

      <button
        type="button"
        class="hover:bg-muted/40 flex w-full items-center justify-between gap-6 py-4 text-left transition-colors"
        @click="sourceManagerOpen = true"
      >
        <span class="flex min-w-0 flex-1 flex-col gap-1 text-left">
          <span class="w-40 shrink-0 text-sm sm:w-56">GitHub 的 Live2D 模型</span>
          <span class="text-muted-foreground text-xs">管理 GitHub 模型源，获取、下载或删除 Live2D 模型</span>
        </span>
        <ChevronRight class="text-muted-foreground size-4 shrink-0" />
      </button>

      <Live2DSettingsCache />
    </template>

    <button
      v-if="canDownloadRemote"
      type="button"
      class="hover:bg-muted/40 flex w-full items-center justify-between gap-6 py-4 text-left transition-colors"
      @click="open = true"
    >
      <span class="flex min-w-0 flex-1 flex-col gap-1 text-left">
        <span class="w-40 shrink-0 text-sm sm:w-56">管理 GitHub 模型</span>
        <span class="text-muted-foreground text-xs">
          管理 GitHub 模型源，获取、下载或删除 Live2D 模型，已保存 {{ sourceStore.sources.length }} 个源
        </span>
      </span>
      <ChevronRight class="text-muted-foreground size-4 shrink-0" />
    </button>

    <template v-if="canUseDesktopPet">
      <SettingsSelectField
        v-model="defaultPetModel"
        label="默认桌宠模型"
        description="用于 Live2D 页面首次加载与桌宠开启时打开的默认桌宠模型"
        :hint="modelHint"
        :placeholder="installedModels.length ? '请选择默认桌宠模型' : '暂无已安装模型'"
        :options="petModelOptions"
        :disabled="loadingModels || !installedModels.length"
      />

      <div class="flex items-center justify-between gap-6 py-4">
        <div class="flex min-w-0 flex-1 flex-col gap-1 text-left">
          <Label class="w-40 shrink-0 text-sm sm:w-56" title="桌宠功能总开关，开启后立即打开默认桌宠">桌宠模式</Label>
          <p class="text-muted-foreground text-xs">开启后立即打开默认桌宠；关闭时会一并关闭正在运行的桌宠</p>
        </div>
        <Switch v-model="petMode" aria-label="桌宠模式" />
      </div>

      <div class="flex items-center justify-between gap-6 py-4" :class="{ 'opacity-60': !petMode }">
        <div class="flex min-w-0 flex-1 flex-col gap-1 text-left">
          <Label class="w-40 shrink-0 text-sm sm:w-56" title="开启后应用启动时会自动打开默认桌宠模型">桌宠随程序启动</Label>
          <p class="text-muted-foreground text-xs">
            {{ petMode ? "开启后应用启动时会自动打开上面的默认桌宠模型" : "需先开启“桌宠模式”后才能设置" }}
          </p>
        </div>
        <Switch v-model="petAutoStart" :disabled="!petMode" aria-label="桌宠随程序启动" />
      </div>
    </template>
  </div>

  <Live2DDownloadDialog
    v-if="canDownloadRemote"
    v-model:open="open"
    :resource-path="resourcePath"
    :installed-models="installedModels"
    @deleted="loadInstalledModels"
  />
  <Live2DWebLocalManagerDialog v-if="browserResourceMode" v-model:open="localManagerOpen" />
  <Live2DWebSourceManagerDialog v-if="browserResourceMode" v-model:open="sourceManagerOpen" />
</template>
