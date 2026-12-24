<script setup lang="ts">
import { Check, CircleAlert, Info, Loader, RotateCcw, SlidersHorizontal, TriangleAlert } from "@lucide/vue"
import { toast } from "vue-sonner"

import {
  getRecognitionAdapter,
  resolveRecognitionCapabilities,
  type RecognitionRuntimeConfig,
  type RecognitionRuntimeConfigState,
} from "@app/core/adapters/recognition"
import ResponsiveDialog from "@app/core/components/custom/dialog/ResponsiveDialog.vue"
import useDevice from "@app/core/hooks/useDevice"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@shadcn/ui/dialog"
import { Input } from "@shadcn/ui/input"
import { Label } from "@shadcn/ui/label"
import { Slider } from "@shadcn/ui/slider"
import { Switch } from "@shadcn/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@shadcn/ui/tabs"

import { recognitionCopy } from "../recognitionCopy"

/** 共用配置草稿键 */
const SHARED_KEY = "__shared__"
const MIN_INTRA_THREADS = 1
const MAX_INTRA_THREADS = 16
const MIN_TOP_K = 1
const MAX_TOP_K = 20
const MIN_THRESHOLD = 0.001
const MAX_THRESHOLD = 1
const DEFAULT_THRESHOLD_VALUE = 0.178475
const DEFAULT_DRAFT: Draft = {
  intraThreads: 4,
  topK: 5,
  thresholdEnabled: false,
  thresholdInput: "",
}

interface Draft {
  intraThreads: number
  topK: number
  thresholdEnabled: boolean
  thresholdInput: string
}

const { isMobile } = useDevice()
const open = defineModel<boolean>("open", { default: false })
const emit = defineEmits<{ changed: [] }>()

const adapter = getRecognitionAdapter()
const capabilities = resolveRecognitionCapabilities(adapter)

const loading = ref(false)
const saving = ref(false)
const loadError = ref("")
const saveError = ref("")
const state = ref<RecognitionRuntimeConfigState | null>(null)
/** 「所有版本共用同一份配置」草稿：随保存按钮统一提交，不单独立即生效 */
const sharedDraft = ref(true)
const activeTab = ref("")
const drafts = ref<Record<string, Draft>>({})

let disposed = false

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const formatThreshold = (value: number) => {
  const rounded = Math.round(value * 1000000) / 1000000
  return String(rounded)
}

const createDraft = (config: RecognitionRuntimeConfig): Draft => ({
  intraThreads: config.intraThreads,
  topK: config.topK,
  thresholdEnabled: config.threshold !== null,
  thresholdInput: config.threshold !== null ? String(config.threshold) : "",
})

const shared = computed(() => sharedDraft.value)
const versions = computed(() => state.value?.versions ?? [])
const draftKey = computed(() => (sharedDraft.value ? SHARED_KEY : activeTab.value))
const currentDraft = computed<Draft | null>(() => drafts.value[draftKey.value] ?? null)
const currentVersion = computed(() => versions.value.find((item) => item.version === activeTab.value) ?? null)

const defaultThresholdHint = computed(() => {
  if (sharedDraft.value) return recognitionCopy.runtimeConfigSharedThresholdHint
  const modelThreshold = currentVersion.value?.modelThreshold
  if (modelThreshold != null) {
    return `当前版本模型默认阈值：${formatThreshold(modelThreshold)}`
  }
  return `当前版本未声明阈值，使用内置默认值 ${DEFAULT_THRESHOLD_VALUE}`
})

/**
 * 用后端状态重建草稿并保持当前选中的版本 Tab 有效
 * @param next 后端返回的运行时配置状态
 */
const applyState = (next: RecognitionRuntimeConfigState) => {
  state.value = next
  sharedDraft.value = next.shared
  const nextDrafts: Record<string, Draft> = {
    [SHARED_KEY]: createDraft(next.sharedConfig),
  }
  for (const item of next.versions) {
    nextDrafts[item.version] = createDraft(item.config)
  }
  drafts.value = nextDrafts
  if (!next.versions.length) {
    activeTab.value = ""
  } else if (!next.versions.some((item) => item.version === activeTab.value)) {
    activeTab.value = next.versions.find((item) => item.active)?.version ?? next.versions[0]!.version
  }
}

const loadState = async () => {
  if (!capabilities.canConfigureRuntime || !adapter.getRuntimeConfigs) {
    loadError.value = "当前端暂不支持配置本地推理参数"
    return
  }
  loading.value = true
  loadError.value = ""
  try {
    const next = await adapter.getRuntimeConfigs()
    if (disposed) return
    applyState(next)
  } catch (error) {
    if (disposed) return
    loadError.value = messageOf(error)
    console.error("读取推理配置失败:", error)
  } finally {
    if (!disposed) loading.value = false
  }
}

/**
 * 切换「所有版本共用同一份配置」草稿（随保存按钮统一提交，不单独立即写入后端）
 * @param value 开关新值
 */
const handleSharedChange = (value: boolean | "indeterminate") => {
  if (saving.value) return
  sharedDraft.value = value === true
  saveError.value = ""
}

const handleTabChange = (value: string | number) => {
  const next = String(value ?? "")
  if (!next || next === activeTab.value) return
  if (sharedDraft.value) {
    toast.info(recognitionCopy.runtimeConfigSharedBlocked)
    return
  }
  activeTab.value = next
  saveError.value = ""
}

const updateDraft = (patch: Partial<Draft>) => {
  const draft = drafts.value[draftKey.value]
  if (!draft) return
  Object.assign(draft, patch)
  saveError.value = ""
}

const onIntraThreadsChange = (value: number[] | number | undefined) => {
  const next = Array.isArray(value) ? value[0] : value
  if (typeof next === "number") updateDraft({ intraThreads: Math.round(next) })
}

const onTopKChange = (value: number[] | number | undefined) => {
  const next = Array.isArray(value) ? value[0] : value
  if (typeof next === "number") updateDraft({ topK: Math.round(next) })
}

const onThresholdDefaultChange = (value: boolean | "indeterminate") => {
  const useDefault = value === true
  if (useDefault) {
    updateDraft({ thresholdEnabled: false })
    return
  }
  const fallback = formatThreshold(currentVersion.value?.modelThreshold ?? DEFAULT_THRESHOLD_VALUE)
  updateDraft({ thresholdEnabled: true, thresholdInput: currentDraft.value?.thresholdInput || fallback })
}

const onThresholdInput = (event: Event) => {
  const target = event.target as HTMLInputElement | null
  if (target) updateDraft({ thresholdInput: target.value })
}

const handleResetDefaults = () => {
  updateDraft({ ...DEFAULT_DRAFT })
  toast.info(recognitionCopy.runtimeConfigResetDone)
}

/**
 * 校验草稿，合法时返回可直接提交的配置
 * @param draft 当前版本或共享配置草稿
 */
const buildConfig = (draft: Draft): { config?: RecognitionRuntimeConfig; error?: string } => {
  if (!Number.isInteger(draft.intraThreads) || draft.intraThreads < MIN_INTRA_THREADS || draft.intraThreads > MAX_INTRA_THREADS) {
    return { error: recognitionCopy.runtimeConfigThreadsError }
  }
  if (!Number.isInteger(draft.topK) || draft.topK < MIN_TOP_K || draft.topK > MAX_TOP_K) {
    return { error: recognitionCopy.runtimeConfigTopKError }
  }
  let threshold: number | null = null
  if (draft.thresholdEnabled) {
    const trimmed = draft.thresholdInput.trim()
    const parsed = Number(trimmed)
    if (!trimmed || !Number.isFinite(parsed) || parsed < MIN_THRESHOLD || parsed > MAX_THRESHOLD) {
      return { error: recognitionCopy.runtimeConfigThresholdError }
    }
    threshold = parsed
  }
  return {
    config: {
      intraThreads: draft.intraThreads,
      topK: draft.topK,
      threshold,
    },
  }
}

/**
 * 草稿与已保存配置是否一致（阈值按数值比较，忽略首尾空白与多余小数 0）
 * @param draft 当前草稿
 * @param config 已保存配置
 */
const isSameConfig = (draft: Draft, config: RecognitionRuntimeConfig) => {
  if (draft.intraThreads !== config.intraThreads || draft.topK !== config.topK) return false
  if (draft.thresholdEnabled !== (config.threshold !== null)) return false
  if (!draft.thresholdEnabled) return true
  const trimmed = draft.thresholdInput.trim()
  const parsed = Number(trimmed)
  return trimmed.length > 0 && Number.isFinite(parsed) && parsed === config.threshold
}

/** 是否存在未保存改动：共用开关或任一版本草稿与后端状态不同 */
const dirty = computed(() => {
  const current = state.value
  if (!current) return false
  if (sharedDraft.value !== current.shared) return true
  const sharedDraftValue = drafts.value[SHARED_KEY]
  if (sharedDraftValue && !isSameConfig(sharedDraftValue, current.sharedConfig)) return true
  for (const item of current.versions) {
    const draft = drafts.value[item.version]
    if (draft && !isSameConfig(draft, item.config)) return true
  }
  return false
})

/** 关闭前是否弹出保存确认 */
const closeConfirmOpen = ref(false)

/** 统一关闭入口：有未保存改动时先弹确认；无改动直接关闭 */
const requestClose = () => {
  if (saving.value) return
  if (dirty.value) {
    closeConfirmOpen.value = true
    return
  }
  open.value = false
}

/** 抽屉/弹窗的关闭守卫：有改动时拦截并弹确认 */
const handleBeforeClose = () => {
  if (saving.value) return false
  if (!dirty.value) return true
  closeConfirmOpen.value = true
  return false
}

/** 放弃未保存改动并关闭 */
const confirmDiscard = () => {
  closeConfirmOpen.value = false
  open.value = false
}

/** 继续编辑：关闭确认框并留在当前弹窗 */
const keepEditing = () => {
  closeConfirmOpen.value = false
}

/** 保存并关闭：校验/保存失败时留在当前弹窗展示错误 */
const confirmSave = async () => {
  closeConfirmOpen.value = false
  await handleSave()
}

const handleSave = async () => {
  if (!state.value || !currentDraft.value || !adapter.saveRuntimeConfig || saving.value) return
  const { config, error } = buildConfig(currentDraft.value)
  if (!config) {
    saveError.value = error ?? recognitionCopy.runtimeConfigThreadsError
    return
  }
  const nextShared = sharedDraft.value
  const wasShared = state.value.shared
  const version = nextShared ? null : activeTab.value || null
  if (!nextShared && !version) {
    saveError.value = recognitionCopy.runtimeConfigNoVersions
    return
  }
  saving.value = true
  saveError.value = ""
  try {
    // 保存按钮统一提交共用开关与当前配置：先按需切换共用模式，再保存配置
    if (nextShared !== wasShared) {
      if (!adapter.setRuntimeConfigShared) throw new Error("当前端暂不支持切换共用配置")
      const switched = await adapter.setRuntimeConfigShared(nextShared)
      if (disposed) return
      state.value = switched
    }
    const updated = await adapter.saveRuntimeConfig(version, config)
    if (disposed) return
    state.value = updated
    sharedDraft.value = updated.shared
    const nextDrafts = { ...drafts.value }
    nextDrafts[SHARED_KEY] = createDraft(updated.sharedConfig)
    if (version) {
      const saved = updated.versions.find((item) => item.version === version)
      if (saved) nextDrafts[version] = createDraft(saved.config)
    }
    drafts.value = nextDrafts
    toast.success(recognitionCopy.runtimeConfigSaved)
    emit("changed")
    open.value = false
  } catch (saveFailure) {
    if (disposed) return
    saveError.value = messageOf(saveFailure)
    toast.error(messageOf(saveFailure))
  } finally {
    if (!disposed) saving.value = false
  }
}

watch(open, (isOpen) => {
  closeConfirmOpen.value = false
  if (!isOpen) {
    saveError.value = ""
    return
  }
  saveError.value = ""
  void loadState()
})

onBeforeUnmount(() => {
  disposed = true
})
</script>

<template>
  <ResponsiveDialog
    v-model:open="open"
    :title="recognitionCopy.runtimeConfigTitle"
    :description="recognitionCopy.runtimeConfigDescription"
    dialog-class="border-border/60 bg-card/95 backdrop-blur-2xl sm:max-w-[560px]"
    footer-class="border-border/60 bg-muted/10 flex-wrap border-t px-5 py-3"
    :before-close="handleBeforeClose"
  >
    <template #header>
      <div class="border-border/60 from-primary/15 via-card/90 to-card/95 border-b bg-gradient-to-br px-5 py-4">
        <div class="flex items-start gap-3 text-left">
          <div class="bg-primary/15 text-primary ring-primary/25 flex size-10 shrink-0 items-center justify-center rounded-xl ring-1">
            <SlidersHorizontal class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex flex-col gap-1">
              <div class="text-base font-semibold tracking-tight">{{ recognitionCopy.runtimeConfigTitle }}</div>
              <p class="text-muted-foreground text-xs leading-relaxed">
                {{ recognitionCopy.runtimeConfigDescription }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </template>

    <div class="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto px-5 py-4">
      <div class="flex flex-col gap-4">
        <Alert v-if="loadError" variant="destructive">
          <CircleAlert />
          <AlertTitle>读取推理配置失败</AlertTitle>
          <AlertDescription>{{ loadError }}</AlertDescription>
        </Alert>

        <div
          v-if="loading && !state"
          class="border-border/60 bg-background/30 text-muted-foreground flex items-center justify-center gap-2 rounded-xl border px-4 py-10 text-xs"
        >
          <Loader class="size-3.5 animate-spin" />
          正在读取推理配置…
        </div>

        <template v-else-if="state">
          <div class="border-border/60 bg-muted/20 flex items-start justify-between gap-3 rounded-xl border p-3 text-left">
            <div class="flex min-w-0 flex-1 flex-col gap-1">
              <Label for="runtime-config-shared" class="text-xs font-medium">{{ recognitionCopy.runtimeConfigSharedLabel }}</Label>
              <p class="text-muted-foreground text-[11px] leading-relaxed">
                {{ shared ? recognitionCopy.runtimeConfigSharedOnHint : recognitionCopy.runtimeConfigSharedOffHint }}
              </p>
            </div>
            <Switch id="runtime-config-shared" :model-value="shared" :disabled="loading || saving" @update:model-value="handleSharedChange" />
          </div>

          <div v-if="versions.length" class="flex flex-col gap-2">
            <Tabs :model-value="activeTab" @update:model-value="handleTabChange">
              <TabsList class="h-auto w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto">
                <TabsTrigger v-for="item in versions" :key="item.version" :value="item.version" class="h-7 flex-none">
                  <span class="font-mono text-xs">v{{ item.version }}</span>
                  <Badge v-if="item.active" variant="default" class="h-4 px-1 text-[10px]">当前</Badge>
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <p v-if="shared" class="text-muted-foreground flex items-center gap-1 text-[11px]">
              <Info class="size-3 shrink-0" />
              {{ recognitionCopy.runtimeConfigSharedBlockedHint }}
            </p>
          </div>
          <div
            v-else
            class="border-border/60 bg-background/30 text-muted-foreground flex items-start gap-2 rounded-xl border px-3 py-3 text-[11px] leading-relaxed"
          >
            <Info class="mt-0.5 size-3.5 shrink-0" />
            <span>{{ recognitionCopy.runtimeConfigNoVersions }}</span>
          </div>

          <div v-if="currentDraft" class="flex flex-col gap-4 text-left">
            <div class="flex flex-col gap-2">
              <div class="flex items-center justify-between gap-2">
                <Label class="text-xs font-medium">{{ recognitionCopy.runtimeConfigThreadsLabel }}</Label>
                <span class="text-muted-foreground font-mono text-xs tabular-nums">{{ currentDraft.intraThreads }} 线程</span>
              </div>
              <Slider
                :model-value="[currentDraft.intraThreads]"
                :min="MIN_INTRA_THREADS"
                :max="MAX_INTRA_THREADS"
                :step="1"
                :disabled="saving"
                @update:model-value="onIntraThreadsChange"
              />
              <p class="text-muted-foreground text-[11px] leading-relaxed">{{ recognitionCopy.runtimeConfigThreadsHint }}</p>
            </div>

            <div class="flex flex-col gap-2">
              <div class="flex items-center justify-between gap-2">
                <Label class="text-xs font-medium">{{ recognitionCopy.runtimeConfigTopKLabel }}</Label>
                <span class="text-muted-foreground font-mono text-xs tabular-nums">{{ currentDraft.topK }} 个</span>
              </div>
              <Slider
                :model-value="[currentDraft.topK]"
                :min="MIN_TOP_K"
                :max="MAX_TOP_K"
                :step="1"
                :disabled="saving"
                @update:model-value="onTopKChange"
              />
              <p class="text-muted-foreground text-[11px] leading-relaxed">{{ recognitionCopy.runtimeConfigTopKHint }}</p>
            </div>

            <div class="border-border/60 flex flex-col gap-2 rounded-xl border p-3">
              <div class="flex items-start justify-between gap-3">
                <div class="flex min-w-0 flex-1 flex-col gap-1">
                  <Label for="runtime-threshold-default" class="text-xs font-medium">
                    {{ recognitionCopy.runtimeConfigThresholdDefaultLabel }}
                  </Label>
                  <p class="text-muted-foreground text-[11px] leading-relaxed">{{ defaultThresholdHint }}</p>
                </div>
                <Switch
                  id="runtime-threshold-default"
                  :model-value="!currentDraft.thresholdEnabled"
                  :disabled="saving"
                  @update:model-value="onThresholdDefaultChange"
                />
              </div>
              <div v-if="currentDraft.thresholdEnabled" class="flex flex-col gap-1.5">
                <Label for="runtime-threshold-input" class="text-xs font-medium">
                  {{ recognitionCopy.runtimeConfigThresholdLabel }}
                </Label>
                <Input
                  id="runtime-threshold-input"
                  :model-value="currentDraft.thresholdInput"
                  type="number"
                  min="0.001"
                  max="1"
                  step="0.001"
                  inputmode="decimal"
                  :disabled="saving"
                  placeholder="0.178475"
                  @input="onThresholdInput"
                />
                <p class="text-muted-foreground text-[11px] leading-relaxed">{{ recognitionCopy.runtimeConfigThresholdHint }}</p>
              </div>
            </div>
          </div>

          <Alert v-if="saveError" variant="destructive">
            <CircleAlert />
            <AlertTitle>无法保存推理配置</AlertTitle>
            <AlertDescription>{{ saveError }}</AlertDescription>
          </Alert>
        </template>
      </div>
    </div>

    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <Button variant="ghost" size="sm" :disabled="!currentDraft || saving || loading" @click="handleResetDefaults">
          <RotateCcw class="size-3.5" />
          {{ recognitionCopy.runtimeConfigResetButton }}
        </Button>
        <div class="flex items-center gap-2">
          <Button v-if="!isMobile" variant="outline" size="sm" :disabled="saving" @click="requestClose">取消</Button>
          <Button size="sm" :disabled="!currentDraft || saving || loading || !dirty" @click="handleSave">
            <Loader v-if="saving" class="size-3.5 animate-spin" />
            <Check v-else class="size-3.5" />
            {{ saving ? recognitionCopy.runtimeConfigSaving : recognitionCopy.runtimeConfigSaveButton }}
          </Button>
        </div>
      </div>
    </template>
  </ResponsiveDialog>

  <!-- 未保存改动的关闭确认：居中弹窗，避免打断抽屉返回层级 -->
  <Dialog v-model:open="closeConfirmOpen">
    <DialogContent class="sm:max-w-sm" @pointer-down-outside.prevent>
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <TriangleAlert class="text-destructive size-4" />
          是否保存配置？
        </DialogTitle>
        <DialogDescription>当前有未保存的修改，关闭后这些修改将不会生效。</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" @click="keepEditing">取消</Button>
        <Button variant="destructive" @click="confirmDiscard">不保存</Button>
        <Button @click="confirmSave">保存配置</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
