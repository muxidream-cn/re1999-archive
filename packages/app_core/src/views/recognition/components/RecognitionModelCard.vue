<script setup lang="ts">
import { Check, CircleAlert, Download, Loader, Sparkles, Trash2, X } from "@lucide/vue"
import { computed } from "vue"

import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@shadcn/ui/card"
import { Progress } from "@shadcn/ui/progress"

import type { RecognitionModelStatus } from "@app/core/adapters/recognition"

const props = defineProps<{
  status: RecognitionModelStatus | null
  busy: boolean
  pending: boolean
  progressPercent: number
}>()

const emit = defineEmits<{
  install: []
  cancel: []
  remove: []
}>()

/**
 * 字节数转可读文本
 * @param bytes 字节数
 */
const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

const state = computed(() => props.status?.state ?? "notInstalled")
const installed = computed(() => props.status?.installed === true && state.value === "ready")
const working = computed(() => state.value === "downloading" || state.value === "verifying" || state.value === "importing")
const stageLabel = computed(() => {
  switch (state.value) {
    case "downloading":
      return "正在下载模型资源"
    case "verifying":
      return "正在校验模型文件"
    case "importing":
      return "正在安装模型资源"
    default:
      return ""
  }
})
const percent = computed(() => Math.max(0, Math.min(100, Math.round(props.progressPercent))))
const totalBytes = computed(() => props.status?.totalBytes ?? 0)
const hasTotal = computed(() => totalBytes.value > 0)
const downloadedLabel = computed(() => formatBytes(props.status?.downloadedBytes ?? 0))
const totalLabel = computed(() => formatBytes(totalBytes.value))
const manifestUrl = computed(() => props.status?.manifestUrl?.trim() ?? "")
const modelDir = computed(() => props.status?.modelDir?.trim() ?? "")
</script>

<template>
  <Card class="shrink-0">
    <CardHeader>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2">
          <CardTitle class="flex items-center gap-2">
            <Sparkles class="text-primary size-4" />
            角色识别模型资源
          </CardTitle>
          <Badge v-if="installed" variant="default">
            <Check />
            已就绪
          </Badge>
          <Badge v-else-if="working" variant="secondary">
            <Loader class="animate-spin" />
            {{ stageLabel }}
          </Badge>
          <Badge v-else-if="state === 'failed'" variant="destructive">
            <CircleAlert />
            安装失败
          </Badge>
          <Badge v-else variant="outline">未安装</Badge>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <span v-if="working && status?.targetVersion" class="text-muted-foreground font-mono text-[11px]">
            目标版本 v{{ status.targetVersion }}
          </span>
          <template v-if="installed">
            <span v-if="status?.version" class="text-muted-foreground font-mono text-[11px]">当前版本 v{{ status.version }}</span>
            <span v-if="hasTotal" class="text-muted-foreground text-[11px]">{{ totalLabel }}</span>
            <Button variant="destructive" size="sm" :disabled="busy" @click="emit('remove')">
              <Trash2 />
              删除模型
            </Button>
          </template>
        </div>
      </div>
      <CardDescription v-if="!installed">
        可选功能：首次使用需下载模型资源（约 196 MB，含头部检测、CCIP 特征模型与角色向量库）。安装后完全本地离线识别，图片不会上传。
      </CardDescription>
      <CardDescription v-else>
        模型已安装，可直接在下方选择图片识别；需要切换或更新模型版本时，请前往「设置 → 角色识别 → 管理模型」。
      </CardDescription>
    </CardHeader>

    <CardContent class="flex flex-col gap-3">
      <template v-if="working">
        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="flex items-center gap-1.5 font-medium">
              <Loader class="text-primary size-3.5 animate-spin" />
              {{ stageLabel }}
            </span>
            <span class="text-muted-foreground tabular-nums">{{ percent }}%</span>
          </div>
          <Progress :model-value="percent" class="h-2" />
          <div class="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span v-if="status?.currentFile" class="max-w-full truncate font-mono" :title="status.currentFile">{{ status.currentFile }}</span>
            <span v-else>准备中…</span>
            <span class="tabular-nums">
              {{ downloadedLabel }}<template v-if="hasTotal"> / {{ totalLabel }}</template>
              <template v-if="status?.filesTotal"> · {{ status.filesCompleted }}/{{ status.filesTotal }} 个文件</template>
            </span>
          </div>
        </div>
        <div v-if="state === 'downloading'" class="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" @click="emit('cancel')">
            <X />
            取消下载
          </Button>
          <span class="text-muted-foreground text-[11px]">已通过校验的文件会保留，重试时自动跳过，不会重复下载。</span>
        </div>
        <p v-else class="text-muted-foreground text-[11px]">请勿关闭应用，完成后即可离线识别。</p>
      </template>

      <template v-else-if="state === 'failed'">
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>模型安装失败</AlertTitle>
          <AlertDescription>{{ status?.error || "安装过程中出现未知错误，请重试。" }}</AlertDescription>
        </Alert>
        <div class="flex flex-wrap items-center gap-2">
          <Button size="lg" :disabled="busy" @click="emit('install')">
            <Loader v-if="pending" class="animate-spin" />
            <Download v-else />
            重试下载
          </Button>
        </div>
      </template>

      <template v-else-if="!installed">
        <div class="flex flex-wrap items-center gap-2">
          <Button size="lg" :disabled="busy" @click="emit('install')">
            <Loader v-if="pending" class="animate-spin" />
            <Download v-else />
            下载模型资源
          </Button>
        </div>
        <p class="text-muted-foreground text-[11px]">
          首次使用会下载最新版本模型包，已通过校验的文件会保留以加速重试；需要切换其他版本请前往「设置 → 角色识别 → 管理模型」。
        </p>
      </template>

      <template v-else>
        <p v-if="modelDir" class="text-muted-foreground w-full cursor-text truncate font-mono text-[11px] select-text" :title="modelDir">
          模型目录：{{ modelDir }}
        </p>
      </template>
    </CardContent>

    <CardFooter v-if="!installed && manifestUrl" class="flex-col items-start gap-1 border-t pt-3">
      <span class="text-muted-foreground text-[11px]">模型下载源</span>
      <span class="text-muted-foreground w-full cursor-text truncate font-mono text-[11px] select-text" :title="manifestUrl">{{ manifestUrl }}</span>
    </CardFooter>
  </Card>
</template>
