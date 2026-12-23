<script setup lang="ts">
import { ScanFace, Settings2, SlidersHorizontal } from "@lucide/vue"

import { getRecognitionAdapter, resolveRecognitionCapabilities, type RecognitionModelStatus } from "@app/core/adapters/recognition"
import useSettings from "@app/core/hooks/useSettings"
import RecognitionRuntimeConfigDialog from "@app/core/views/recognition/components/RecognitionRuntimeConfigDialog.vue"
import RecognitionVersionManagerDialog from "@app/core/views/recognition/components/RecognitionVersionManagerDialog.vue"
import { recognitionCopy } from "@app/core/views/recognition/recognitionCopy"
import { Button } from "@shadcn/ui/button"
import { Label } from "@shadcn/ui/label"

const settings = useSettings()
const adapter = getRecognitionAdapter()
const capabilities = resolveRecognitionCapabilities(adapter)
const open = ref(false)
const runtimeConfigOpen = ref(false)

const resourcePath = computed(() => settings.getValue("recognition.resourcePath") ?? "")

const status = ref<RecognitionModelStatus | null>(null)
const loadingStatus = ref(false)
const loadError = ref("")
let loadSeed = 0

/** 读取本地模型状态（只读本地，不请求版本列表） */
const loadStatus = async () => {
  const seed = ++loadSeed
  loadError.value = ""
  if (!capabilities.canManageLocalModel) {
    status.value = null
    loadingStatus.value = false
    return
  }
  loadingStatus.value = true
  try {
    const next = await adapter.getModelStatus()
    if (seed !== loadSeed) return
    status.value = next
  } catch (error) {
    if (seed !== loadSeed) return
    loadError.value = error instanceof Error ? error.message : String(error)
    console.error("读取角色识别模型状态失败:", error)
  } finally {
    if (seed === loadSeed) loadingStatus.value = false
  }
}

watch(
  resourcePath,
  async (next, previous) => {
    if (next.trim() !== (previous ?? "").trim() && capabilities.canChangeResourceFolder) {
      try {
        await adapter.setResourceRoot(next)
      } catch (error) {
        console.error("切换角色识别资源目录失败:", error)
      }
    }
    await loadStatus()
  },
  { immediate: true }
)

const summary = computed(() => {
  if (!capabilities.supported) return recognitionCopy.unsupportedTitle
  if (!capabilities.hasLocalInference) return recognitionCopy.cloudOnlyNoModel
  if (loadError.value) return loadError.value
  const current = status.value
  if (!current) return loadingStatus.value ? "正在读取本地推理状态…" : "尚未安装模型资源，可在识别页下载最新版本"
  if (!current.installed) {
    if (current.installedVersions.length) return `当前模型不完整，本地已安装 ${current.installedVersions.length} 个版本目录`
    return "尚未安装模型资源，可在识别页下载最新版本"
  }
  return `当前使用 v${current.version ?? "未知"} · 本地已安装 ${current.installedVersions.length} 个版本`
})
</script>

<template>
  <div class="divide-y">
    <div class="flex items-center justify-between gap-6 py-4">
      <div class="flex min-w-0 flex-col gap-1">
        <Label class="flex items-center gap-1.5 text-sm" title="管理角色识别模型版本">
          <ScanFace class="text-primary size-3.5" />
          模型版本
        </Label>
        <p class="text-muted-foreground text-xs">{{ summary }}</p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <Button v-if="capabilities.canConfigureRuntime" variant="outline" size="sm" @click="runtimeConfigOpen = true">
          <SlidersHorizontal class="size-3.5" />
          {{ recognitionCopy.runtimeConfigButton }}
        </Button>
        <Button variant="outline" size="sm" :disabled="!capabilities.canManageLocalModel" @click="open = true">
          <Settings2 class="size-3.5" />
          {{ recognitionCopy.manageLocalButton }}
        </Button>
      </div>
    </div>
  </div>

  <RecognitionVersionManagerDialog v-model:open="open" @changed="loadStatus" />
  <RecognitionRuntimeConfigDialog v-model:open="runtimeConfigOpen" />
</template>
