<script setup lang="ts">
import { Cloud, Info, Monitor } from "@lucide/vue"

import useRecognition from "@app/core/hooks/useRecognition"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@shadcn/ui/card"

import RecognitionCandidatePanel from "./components/RecognitionCandidatePanel.vue"
import RecognitionModelCard from "./components/RecognitionModelCard.vue"
import RecognitionStage from "./components/RecognitionStage.vue"

const {
  adapter,
  supported,
  modelStatus,
  busy,
  pendingAction,
  progressPercent,
  dragActive,
  previewFileName,
  previewUrl,
  recognizing,
  result,
  activeTarget,
  roleNameMap,
  rolesError,
  rolesLoading,
  canRecognize,
  installModel,
  cancelInstall,
  removeModel,
  pickImage,
  recognize,
  selectHead,
  selectTarget,
} = useRecognition()
</script>

<template>
  <div class="flex h-full min-h-0 w-full flex-col gap-3 overflow-y-auto p-1 pb-4">
    <div class="flex flex-wrap items-end justify-between gap-2 border-b pb-2">
      <div class="flex flex-col gap-0.5">
        <p class="text-muted-foreground text-xs">本地角色识别测试：检测图片中的头部并匹配最可能的角色，用于验证模型效果，不改动壁纸库与角色数据。</p>
      </div>
      <Badge variant="outline" class="h-6 px-2.5">
        <Monitor v-if="adapter.kind === 'local'" />
        <Cloud v-else />
        {{ adapter.kind === "local" ? "本地推理" : adapter.kind === "cloud" ? "云端识别" : "暂不支持" }}
      </Badge>
    </div>

    <Card v-if="!supported">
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
      <RecognitionModelCard
        :status="modelStatus"
        :busy="busy"
        :pending="pendingAction"
        :progress-percent="progressPercent"
        @install="installModel"
        @cancel="cancelInstall"
        @remove="removeModel"
      />

      <div class="grid min-h-0 grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,1fr)]">
        <RecognitionStage
          :preview-url="previewUrl"
          :file-name="previewFileName"
          :drag-active="dragActive"
          :recognizing="recognizing"
          :result="result"
          :active-target="activeTarget"
          :can-recognize="canRecognize"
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
</template>
