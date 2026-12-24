<script setup lang="ts">
import { Cloud, FolderOpen, Info, Loader, Monitor, Play, RefreshCcw, Settings2, SlidersHorizontal, Square } from "@lucide/vue"

import ResponsiveDialog from "@app/core/components/custom/dialog/ResponsiveDialog.vue"
import useDevice from "@app/core/hooks/useDevice"
import useRecognition from "@app/core/hooks/useRecognition"
import { cn } from "@app/core/lib/utils"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@shadcn/ui/card"
import { Label } from "@shadcn/ui/label"
import { Progress } from "@shadcn/ui/progress"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@shadcn/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@shadcn/ui/toggle-group"

import RecognitionCandidatePanel from "./components/RecognitionCandidatePanel.vue"
import RecognitionGalleryStrip from "./components/RecognitionGalleryStrip.vue"
import RecognitionImagePanel from "./components/RecognitionImagePanel.vue"
import RecognitionRuntimeConfigDialog from "./components/RecognitionRuntimeConfigDialog.vue"
import RecognitionSettingsDrawer from "./components/RecognitionSettingsDrawer.vue"
import RecognitionVersionManagerDialog from "./components/RecognitionVersionManagerDialog.vue"
import { imageCountLimitText, imageLimitHint, recognitionCopy } from "./recognitionCopy"

const {
  capabilities,
  cloudMode,
  ready,
  toggleInferenceMode,
  busy,
  modelStatus,
  modelReady,
  dragActive,
  items,
  selectedPath,
  selectedItem,
  previewFileName,
  previewUrl,
  recognizing,
  result,
  activeTarget,
  roleNameMap,
  rolesError,
  rolesLoading,
  canRecognize,
  batchRunning,
  stopRequested,
  completedCount,
  batchProgressPercent,
  directoryPath,
  recursive,
  scanning,
  scanError,
  scanTruncated,
  refreshModelStatus,
  pickImageDirectory,
  pickImages,
  scanDirectory,
  recognizeAll,
  recognize,
  stopBatch,
  selectItem,
  selectHead,
  selectTarget,
} = useRecognition()

const { isMobile } = useDevice()

const versionDialogOpen = ref(false)
const runtimeConfigDialogOpen = ref(false)
const guideDialogOpen = ref(false)
/** 移动端角色识别设置抽屉开关（含推理配置与模型版本入口） */
const settingsDrawerOpen = ref(false)

/** 顶部批量/画廊卡片：支持目录扫描的端始终显示文件夹入口，其余端选图后显示进度与画廊 */
const showBatchCard = computed(() => capabilities.canScanDirectory || items.value.length > 0 || Boolean(scanError.value))

/** 当前模式下单张图片大小限制提示 */
const imageLimitText = computed(() => imageLimitHint(cloudMode.value, cloudMode.value ? capabilities.cloudMaxImageMb : capabilities.localMaxImageMb))

/** 就绪徽章文案：版本号统一 v 前缀 */
const readyLabel = computed(() => {
  const version = modelStatus.value?.version?.trim()
  if (!version) return "模型版本识别失败"
  const normalized = /^v/i.test(version) ? version : `v${version}`
  return `本地 ${normalized}`
})

/** 识别进行中禁止切换推理方式，避免本地与云端结果口径混用 */
const modeSwitchDisabled = computed(() => !capabilities.supported || busy.value || batchRunning.value || scanning.value || recognizing.value)

/**
 * 切换推理方式：ToggleGroup 单选的值为 cloud / local，与当前模式一致时忽略
 * @param value 选中的模式值（单选时可能为字符串或空数组）
 */
const handleInferenceModeChange = (value: unknown) => {
  const next = Array.isArray(value) ? value[0] : value
  if (next !== "cloud" && next !== "local") return
  if (next === (cloudMode.value ? "cloud" : "local")) return
  toggleInferenceMode()
}
</script>

<template>
  <div class="h-full min-h-0 w-full max-w-full min-w-0 overflow-x-hidden overflow-y-auto">
    <div class="flex w-full min-w-0 flex-col gap-3 p-1 pb-4">
      <div class="flex shrink-0 flex-wrap items-end justify-between gap-2 border-b pb-2">
        <div class="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
          <ToggleGroup
            v-if="capabilities.canSwitchInferenceMode"
            :model-value="cloudMode ? 'cloud' : 'local'"
            type="single"
            variant="outline"
            size="sm"
            @update:model-value="handleInferenceModeChange"
          >
            <ToggleGroupItem
              value="cloud"
              aria-label="云端推理"
              title="切换到云端推理（需联网，上传整图到服务端）"
              :disabled="modeSwitchDisabled"
              class="h-6 px-2"
            >
              <Cloud class="h-4 w-4" />
            </ToggleGroupItem>
            <ToggleGroupItem value="local" aria-label="本地推理" title="切换到本机本地推理" :disabled="modeSwitchDisabled" class="h-6 px-2">
              <Monitor class="h-4 w-4" />
            </ToggleGroupItem>
          </ToggleGroup>
          <Badge
            v-if="capabilities.supported"
            :variant="ready ? 'default' : 'outline'"
            class="h-6 px-2.5"
            :class="cn(!ready && 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-400')"
          >
            <Monitor v-if="!cloudMode" />
            <Cloud v-else />
            {{ cloudMode ? "云端推理" : modelReady ? readyLabel : "本地推理未安装" }}
          </Badge>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Button variant="outline" @click="guideDialogOpen = true">
            <Info class="size-3.5" />
            模式说明
          </Button>

          <ResponsiveDialog
            v-model:open="guideDialogOpen"
            title="本地推理与云端推理说明"
            dialog-class="sm:max-w-2xl"
            hide-mobile-footer
            mobile-direction="up"
          >
            <div class="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto p-4">
              <Tabs :default-value="capabilities.hasLocalInference ? 'local' : 'cloud'" class="gap-3">
                <TabsList class="grid w-full grid-cols-2">
                  <TabsTrigger value="local">
                    <Monitor />
                    本地推理
                  </TabsTrigger>
                  <TabsTrigger value="cloud">
                    <Cloud />
                    云端推理
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="local" class="text-muted-foreground text-xs leading-relaxed">
                  <ul class="list-disc space-y-2 pl-4">
                    <li>
                      <span class="text-foreground font-medium">速度超快：</span>
                      裁切头像约 0.2 秒/张；整图首次约 0.9 秒、后续约 0.3 秒/张；支持多张图片或文件夹批量识别。
                    </li>
                    <li>
                      <span class="text-foreground font-medium">配置极低(需本站APP)：</span>
                      普通 CPU 即可，无需独立显卡，无需联网；默认 4 线程推理，可在「{{ recognitionCopy.runtimeConfigButton }}」中调整线程数、Top-K
                      候选数与阈值，图片全程在本机处理、不上传。
                    </li>
                    <li>
                      <span class="text-foreground font-medium">版本一致：</span>
                      模型、向量文件均与云端使用同一版本；可在「管理本地推理」中下载和切换。
                    </li>
                    <li>
                      <span class="text-foreground font-medium">隐私与合规：</span>
                      全程无上传，图片不出本机，不涉及素材外传。
                    </li>
                  </ul>
                </TabsContent>
                <TabsContent value="cloud" class="text-muted-foreground text-xs leading-relaxed">
                  <ul class="list-disc space-y-2 pl-4">
                    <li>
                      <span class="text-foreground font-medium">功能限制：</span>
                      云端推理暂不支持批量识别（「识别全部」仅本地推理可用），请逐张识别或切换到本地推理。
                    </li>
                    <li>
                      <span class="text-foreground font-medium">性能限制：</span>
                      服务器性能与带宽有限，服务端并发或网络较差时可能排队变慢或提示「角色识别请求过多，请稍后再试」，因此云端推理仅供尝鲜试用。
                    </li>
                    <li>
                      <span class="text-foreground font-medium">隐私与用途：</span>
                      需联网并上传整图（单张 ≤10 MB、≤4096×4096 像素）；图片仅在服务端内存中用于本次识别，不落盘、不存储，也不会加入向量库。
                    </li>
                  </ul>
                </TabsContent>
              </Tabs>
            </div>
          </ResponsiveDialog>
          <template v-if="!isMobile">
            <Button v-if="capabilities.canConfigureRuntime" variant="outline" @click="runtimeConfigDialogOpen = true">
              <SlidersHorizontal class="size-3.5" />{{ recognitionCopy.runtimeConfigButton }}
            </Button>
            <Button v-if="capabilities.canManageLocalModel" :disabled="cloudMode" @click="versionDialogOpen = true">
              <Settings2 class="size-3.5" />{{ recognitionCopy.manageLocalButton }}
            </Button>
          </template>
          <Button v-else variant="outline" title="打开角色识别设置：推理配置与模型版本" @click="settingsDrawerOpen = true">
            <Settings2 class="size-3.5" />
            设置
          </Button>
        </div>
      </div>

      <Card v-if="!capabilities.supported" class="shrink-0">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <Info class="text-muted-foreground size-4" />
            {{ recognitionCopy.unsupportedTitle }}
          </CardTitle>
          <CardDescription>{{ recognitionCopy.unsupportedDescription }}</CardDescription>
        </CardHeader>
      </Card>

      <template v-else>
        <Card v-if="showBatchCard" class="min-w-0 shrink-0 overflow-hidden">
          <CardContent class="flex min-w-0 flex-col gap-2">
            <div v-if="capabilities.canScanDirectory" class="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" :disabled="scanning" @click="pickImageDirectory">
                <FolderOpen />
                选择文件夹
              </Button>
              <span class="text-muted-foreground min-w-0 flex-1 truncate font-mono text-[11px]" :title="directoryPath">
                {{ directoryPath || "选择文件夹后可批量扫描并识别其中的图片" }}
              </span>
              <Label for="recognition-recursive" class="text-muted-foreground inline-flex items-center gap-1.5 text-xs font-normal">
                <input
                  id="recognition-recursive"
                  v-model="recursive"
                  type="checkbox"
                  class="accent-primary size-3.5"
                  :disabled="scanning || batchRunning"
                />
                包含子文件夹
              </Label>
              <Button variant="outline" size="sm" :disabled="!directoryPath.trim() || scanning" @click="scanDirectory">
                <Loader v-if="scanning" class="animate-spin" />
                <RefreshCcw v-else />
                {{ scanning ? "扫描中…" : items.length ? "重新扫描" : "扫描" }}
              </Button>
            </div>

            <Alert v-if="scanError" variant="destructive">
              <Info />
              <AlertTitle>无法导入图片</AlertTitle>
              <AlertDescription>{{ scanError }}</AlertDescription>
            </Alert>
            <Alert v-if="scanTruncated">
              <Info />
              <AlertTitle>图片数量超出上限</AlertTitle>
              <AlertDescription>{{ imageCountLimitText(capabilities.maxImageCount) }}</AlertDescription>
            </Alert>

            <div v-if="items.length" class="flex min-w-0 items-center gap-2">
              <Badge variant="outline" class="shrink-0 font-mono">{{ completedCount }}/{{ items.length }} 已处理</Badge>
              <Progress :model-value="batchProgressPercent" class="h-1.5 min-w-0 flex-1" />
              <div class="flex shrink-0 items-center gap-2">
                <Button size="sm" class="shrink-0" :disabled="!ready || batchRunning || scanning" @click="recognizeAll">
                  <Play />
                  识别全部
                </Button>
                <Button v-if="batchRunning" variant="destructive" size="sm" class="shrink-0" @click="stopBatch">
                  <Loader v-if="stopRequested" class="animate-spin" />
                  <Square v-else />
                  {{ stopRequested ? "正在停止…" : "停止" }}
                </Button>
              </div>
            </div>

            <RecognitionGalleryStrip :items="items" :selected-path="selectedPath" @select="selectItem" />
          </CardContent>
        </Card>

        <div class="grid min-w-0 shrink-0 grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,1fr)]">
          <RecognitionImagePanel
            :preview-url="previewUrl"
            :file-name="previewFileName"
            :drag-active="dragActive"
            :recognizing="recognizing"
            :item-status="selectedItem?.status ?? 'idle'"
            :item-error="selectedItem?.error ?? null"
            :result="result"
            :active-target="activeTarget"
            :can-recognize="canRecognize"
            :role-name-map="roleNameMap"
            :image-limit-hint="imageLimitText"
            @pick="pickImages"
            @recognize="recognize"
            @select-head="selectHead"
          />
          <RecognitionCandidatePanel
            :result="result"
            :active-target="activeTarget"
            :role-name-map="roleNameMap"
            :roles-error="rolesError"
            :roles-loading="rolesLoading"
            @select-target="selectTarget"
          />
        </div>
      </template>
    </div>

    <RecognitionVersionManagerDialog
      v-if="capabilities.canManageLocalModel && !cloudMode"
      v-model:open="versionDialogOpen"
      @changed="refreshModelStatus"
    />
    <RecognitionRuntimeConfigDialog v-if="capabilities.canConfigureRuntime" v-model:open="runtimeConfigDialogOpen" />

    <!-- 移动端角色识别设置抽屉：推理配置与模型版本管理 -->
    <RecognitionSettingsDrawer v-model:open="settingsDrawerOpen" />
  </div>
</template>
