<script setup lang="ts">
import { Cloud, FolderOpen, Info, Loader, Monitor, Play, RefreshCcw, Settings2, Square } from "@lucide/vue"

import useRecognition from "@app/core/hooks/useRecognition"
import { cn } from "@app/core/lib/utils"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@shadcn/ui/card"
import { Label } from "@shadcn/ui/label"
import { Progress } from "@shadcn/ui/progress"

import RecognitionCandidatePanel from "./components/RecognitionCandidatePanel.vue"
import RecognitionGalleryStrip from "./components/RecognitionGalleryStrip.vue"
import RecognitionImagePanel from "./components/RecognitionImagePanel.vue"
import RecognitionVersionManagerDialog from "./components/RecognitionVersionManagerDialog.vue"

const {
  adapter,
  supported,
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

/** 就绪徽章文案：版本号统一 v 前缀 */
const readyLabel = computed(() => {
  const version = modelStatus.value?.version?.trim()
  if (!version) return "模型已就绪"
  const normalized = /^v/i.test(version) ? version : `v${version}`
  return `${normalized} 已就绪`
})
</script>

<template>
  <div class="h-full min-h-0 w-full max-w-full min-w-0 overflow-x-hidden overflow-y-auto">
    <div class="flex w-full min-w-0 flex-col gap-3 p-1 pb-4">
      <div class="flex shrink-0 flex-wrap items-end justify-between gap-2 border-b pb-2">
        <div class="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
          <Badge
            v-if="supported"
            :variant="modelReady ? 'default' : 'outline'"
            class="h-6 px-2.5"
            :class="cn(!modelReady && 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-400')"
          >
            {{ modelReady ? readyLabel : "本地模型未安装" }}
          </Badge>
          <Badge variant="outline" class="h-6 px-2.5">
            <Monitor v-if="adapter.kind === 'local'" />
            <Cloud v-else />
            {{ adapter.kind === "local" ? "本地推理" : adapter.kind === "cloud" ? "云端识别" : "暂不支持" }}
          </Badge>
          <Info class="size-3.5" /> 推理在本机完成，图片不会上传。
        </div>
        <Button :disabled="!supported" @click="versionDialogOpen = true"> <Settings2 class="size-3.5" />管理模型</Button>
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
              <Button size="sm" :disabled="!modelReady || batchRunning || scanning" @click="recognizeAll">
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

    <RecognitionVersionManagerDialog v-if="supported" v-model:open="versionDialogOpen" @changed="refreshModelStatus" />
  </div>
</template>
