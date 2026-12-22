<script setup lang="ts">
import { Cloud, FolderOpen, Info, Loader, Monitor, Play, RefreshCcw, Settings2, Square } from "@lucide/vue"

import useRecognition from "@app/core/hooks/useRecognition"
import { cn } from "@app/core/lib/utils"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@shadcn/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@shadcn/ui/dialog"
import { Label } from "@shadcn/ui/label"
import { Progress } from "@shadcn/ui/progress"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@shadcn/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@shadcn/ui/toggle-group"

import RecognitionCandidatePanel from "./components/RecognitionCandidatePanel.vue"
import RecognitionGalleryStrip from "./components/RecognitionGalleryStrip.vue"
import RecognitionImagePanel from "./components/RecognitionImagePanel.vue"
import RecognitionVersionManagerDialog from "./components/RecognitionVersionManagerDialog.vue"

const {
  adapter,
  supported,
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
  pickImage,
  pickImageDirectory,
  scanDirectory,
  recognizeAll,
  recognize,
  stopBatch,
  selectItem,
  selectHead,
  selectTarget,
} = useRecognition()

const versionDialogOpen = ref(false)
const guideDialogOpen = ref(false)

/** 就绪徽章文案：版本号统一 v 前缀 */
const readyLabel = computed(() => {
  const version = modelStatus.value?.version?.trim()
  if (!version) return "模型已就绪"
  const normalized = /^v/i.test(version) ? version : `v${version}`
  return `本地模型 ${normalized} 已就绪`
})

/** 识别进行中禁止切换推理方式，避免本地与云端结果口径混用 */
const modeSwitchDisabled = computed(() => !supported || busy.value || batchRunning.value || scanning.value || recognizing.value)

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
          <Badge
            v-if="supported"
            :variant="ready ? 'default' : 'outline'"
            class="h-6 px-2.5"
            :class="cn(!ready && 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-400')"
          >
            <Monitor v-if="!cloudMode" />
            <Cloud v-else />
            {{ cloudMode ? "云端识别已就绪" : modelReady ? readyLabel : "本地模型未安装" }}
          </Badge>
          <ToggleGroup
            v-if="supported"
            :model-value="cloudMode ? 'cloud' : 'local'"
            type="single"
            variant="outline"
            size="sm"
            @update:model-value="handleInferenceModeChange"
          >
            <ToggleGroupItem
              value="cloud"
              aria-label="云端识别"
              title="切换到云端识别（需联网，上传整图到服务端）"
              :disabled="modeSwitchDisabled"
              class="h-6 px-2"
            >
              <Cloud class="h-4 w-4" />
            </ToggleGroupItem>
            <ToggleGroupItem value="local" aria-label="本地推理" title="切换到本机本地推理" :disabled="modeSwitchDisabled" class="h-6 px-2">
              <Monitor class="h-4 w-4" />
            </ToggleGroupItem>
          </ToggleGroup>
          <Info class="size-3.5" />
          {{ cloudMode ? "图片会上传到服务端识别，需联网。" : "推理在本机完成，图片不会上传。" }}
        </div>
        <div class="flex items-center gap-2">
          <Dialog v-model:open="guideDialogOpen">
            <DialogTrigger as-child>
              <Button variant="outline">
                <Info class="size-3.5" />
                模式说明
              </Button>
            </DialogTrigger>
            <DialogContent class="max-w-xl">
              <DialogHeader>
                <DialogTitle>本地推理与云端识别说明</DialogTitle>
              </DialogHeader>
              <Tabs default-value="local" class="gap-3">
                <TabsList class="grid w-full grid-cols-2">
                  <TabsTrigger value="local">
                    <Monitor />
                    本地推理（推荐）
                  </TabsTrigger>
                  <TabsTrigger value="cloud">
                    <Cloud />
                    云端识别（仅供试用）
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="local" class="text-muted-foreground text-xs leading-relaxed">
                  <ul class="list-disc space-y-2 pl-4">
                    <li>
                      <span class="text-foreground font-medium">速度超快：</span>
                      裁切头像约 0.2 秒/张；整图首次约 0.9 秒、后续约 0.3 秒/张；支持文件夹批量识别。
                    </li>
                    <li>
                      <span class="text-foreground font-medium">配置极低：</span>
                      普通 CPU 即可，无需独立显卡，无需联网；默认 4 线程推理（可调），图片全程在本机处理、不上传。
                    </li>
                    <li>
                      <span class="text-foreground font-medium">版本一致：</span>
                      识别模型与云端使用同一版本口径；可在「管理本地模型」中升级或切换模型版本。
                    </li>
                    <li>
                      <span class="text-foreground font-medium">隐私与合规：</span>
                      全程无上传，图片不出本机，不涉及素材外传。
                    </li>
                  </ul>
                </TabsContent>
                <TabsContent value="cloud" class="text-muted-foreground text-xs leading-relaxed">
                  <ul class="list-disc space-y-2 pl-4">
                    <li><span class="text-foreground font-medium">功能限制：</span> 云端模式暂不支持文件夹一键「全部识别」，仅支持单张识别。</li>
                    <li>
                      <span class="text-foreground font-medium">性能限制：</span>
                      服务器性能与带宽有限，服务端串行处理、等待队列上限
                      8；并发或网络较差时可能排队变慢或提示「角色识别请求过多，请稍后再试」，因此云端识别仅供尝鲜试用。
                    </li>
                    <li>
                      <span class="text-foreground font-medium">隐私与用途：</span>
                      需联网并上传整图（单张 ≤10 MB、≤4096×4096 像素）；图片仅在服务端内存中用于本次识别，不落盘、不存储，也不会加入向量库。
                    </li>
                  </ul>
                </TabsContent>
              </Tabs>
              <DialogFooter>
                <Button variant="outline" @click="guideDialogOpen = false">知道了</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Button :disabled="!supported || cloudMode" @click="versionDialogOpen = true"> <Settings2 class="size-3.5" />管理本地模型 </Button>
        </div>
      </div>

      <Card v-if="!supported" class="shrink-0">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <Info class="text-muted-foreground size-4" />
            当前端暂未接入角色识别
          </CardTitle>
          <CardDescription>Windows 桌面端已支持本地识别；Web 端与 Android 端的接入计划如下：</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-2">
          <Alert>
            <Info />
            <AlertTitle>Web 端：云端识别（仅保留前端抽象）</AlertTitle>
            <AlertDescription>
              后续由用户在网页端裁切头像，只上传裁切后的头像到服务端识别；本次只预留了适配器契约（recognizeCrop），服务端接口与页面尚未实现。
            </AlertDescription>
          </Alert>
          <Alert>
            <Info />
            <AlertTitle>Android 端：本地识别（后续接入）</AlertTitle>
            <AlertDescription>
              后续复用同一套 Rust ONNX 推理代码（头部检测、CCIP 编码与向量比对）实现纯本地识别，本次先以 Windows 端验证效果。
            </AlertDescription>
          </Alert>
        </CardContent>
        <CardFooter class="text-muted-foreground border-t text-[11px]">
          <Info class="size-3.5" />
          {{
            adapter.kind === "cloud"
              ? "Web 端使用云端识别：只上传裁切后的头像，不上传原图。"
              : "Android 端计划在后续版本接入本地推理，模型资源将首次运行时下载。"
          }}
        </CardFooter>
      </Card>

      <template v-else>
        <Card class="min-w-0 shrink-0 overflow-hidden">
          <CardContent class="flex min-w-0 flex-col gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" :disabled="scanning" @click="pickImageDirectory">
                <FolderOpen />
                选择图片文件夹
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
              <AlertTitle>无法扫描图片</AlertTitle>
              <AlertDescription>{{ scanError }}</AlertDescription>
            </Alert>
            <Alert v-if="scanTruncated">
              <Info />
              <AlertTitle>图片数量超出上限</AlertTitle>
              <AlertDescription>文件夹内图片超过 3000 张，仅列出前 3000 张。</AlertDescription>
            </Alert>

            <div v-if="items.length" class="flex flex-wrap items-center gap-2">
              <Badge variant="outline" class="font-mono">{{ completedCount }} / {{ items.length }} 已处理</Badge>
              <Progress :model-value="batchProgressPercent" class="h-1.5 min-w-24 flex-1" />
              <Button
                size="sm"
                :disabled="!modelReady || batchRunning || scanning || cloudMode"
                :title="cloudMode ? '云端识别仅供试用，文件夹批量识别请切换本地推理' : undefined"
                @click="recognizeAll"
              >
                <Play />
                识别全部
              </Button>
              <Button v-if="batchRunning" variant="destructive" size="sm" @click="stopBatch">
                <Loader v-if="stopRequested" class="animate-spin" />
                <Square v-else />
                {{ stopRequested ? "正在停止…" : "停止" }}
              </Button>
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
            :cloud-mode="cloudMode"
            :role-name-map="roleNameMap"
            @pick="pickImage"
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

    <RecognitionVersionManagerDialog v-if="supported && !cloudMode" v-model:open="versionDialogOpen" @changed="refreshModelStatus" />
  </div>
</template>
