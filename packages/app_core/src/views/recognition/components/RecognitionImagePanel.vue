<script setup lang="ts">
import { ImagePlus, Info, Loader, RefreshCcw, ScanFace } from "@lucide/vue"
import { computed, type CSSProperties } from "vue"

import { cn } from "@app/core/lib/utils"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@shadcn/ui/card"

import type { RecognitionResult } from "@app/core/adapters/recognition"
import type { RecognitionItemStatus } from "@app/core/hooks/useRecognition"

const props = defineProps<{
  previewUrl: string
  fileName: string
  dragActive: boolean
  recognizing: boolean
  itemStatus: RecognitionItemStatus
  itemError: string | null
  result: RecognitionResult | null
  activeTarget: number | "whole"
  canRecognize: boolean
}>()

const emit = defineEmits<{
  pick: []
  recognize: []
  selectHead: [headIndex: number]
}>()

/**
 * 归一化 bbox 转绝对定位百分比
 * @param bbox 归一化坐标 [x, y, w, h]
 */
const boxStyle = (bbox: [number, number, number, number]): CSSProperties => ({
  left: `${bbox[0] * 100}%`,
  top: `${bbox[1] * 100}%`,
  width: `${bbox[2] * 100}%`,
  height: `${bbox[3] * 100}%`,
})

const hasImage = computed(() => Boolean(props.previewUrl))
const showRetry = computed(() => Boolean(props.result) || props.itemStatus === "error")
</script>

<template>
  <Card class="flex min-h-0 flex-col">
    <CardHeader>
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="flex flex-col gap-0.5">
          <CardTitle class="flex items-center gap-2">
            <ScanFace class="text-primary size-4" />
            图片与检测框
          </CardTitle>
          <CardDescription>选择、拖入或从顶部缩略图选择图片后会自动识别；识别后点击检测框可切换查看不同头部的候选。</CardDescription>
        </div>
        <div v-if="hasImage" class="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" :disabled="recognizing" @click="emit('pick')">
            <ImagePlus />
            更换图片
          </Button>
          <Button v-if="showRetry" size="sm" :disabled="!canRecognize" @click="emit('recognize')">
            <Loader v-if="recognizing" class="animate-spin" />
            <RefreshCcw v-else />
            {{ recognizing ? "识别中…" : "重新识别" }}
          </Button>
        </div>
      </div>
    </CardHeader>

    <CardContent class="flex min-h-0 flex-1 flex-col gap-3">
      <div
        v-if="!hasImage"
        class="flex min-h-[280px] flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-dashed p-6 text-center transition-colors"
        :class="cn(dragActive ? 'border-primary bg-primary/5' : 'border-border bg-muted/30')"
      >
        <div
          class="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full transition-colors"
          :class="cn(dragActive && 'bg-primary/10 text-primary')"
        >
          <ImagePlus class="size-5" />
        </div>
        <div class="flex flex-col gap-1">
          <p class="text-sm font-medium">{{ dragActive ? "松开鼠标以载入图片" : "将图片拖到这里，或点击下方按钮选择" }}</p>
          <p class="text-muted-foreground text-xs">支持 PNG / JPG / JPEG / WEBP / BMP / GIF，单张不超过 100 MB；置入后自动识别，全程在本地完成。</p>
        </div>
        <Button size="lg" class="mt-1" @click="emit('pick')">
          <ImagePlus />
          选择图片
        </Button>
      </div>

      <template v-else>
        <div class="bg-muted/40 flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg p-2">
          <div class="ring-border relative inline-block max-w-full overflow-hidden rounded-md shadow-sm ring-1">
            <img :src="previewUrl" :alt="fileName" class="block h-auto max-h-[56vh] w-auto max-w-full object-contain" draggable="false" />
            <div v-if="result" class="pointer-events-none absolute inset-0">
              <button
                v-for="head in result.heads"
                :key="head.headIndex"
                type="button"
                class="focus-visible:ring-primary/60 pointer-events-auto absolute cursor-pointer rounded-sm border-2 transition-colors focus-visible:ring-2 focus-visible:outline-none"
                :class="cn(activeTarget === head.headIndex ? 'border-primary bg-primary/15' : 'border-primary/70 hover:bg-primary/10')"
                :style="boxStyle(head.bbox)"
                :aria-label="`查看第 ${head.headIndex + 1} 个头部的候选角色`"
                :aria-pressed="activeTarget === head.headIndex"
                @click="emit('selectHead', head.headIndex)"
              >
                <span
                  class="bg-primary text-primary-foreground absolute top-0 left-0 flex size-4 items-center justify-center rounded-br-sm text-[10px] leading-none font-semibold"
                >
                  {{ head.headIndex + 1 }}
                </span>
              </button>
            </div>
            <div v-if="recognizing" class="bg-background/60 absolute inset-0 flex items-center justify-center gap-2 text-xs backdrop-blur-[1px]">
              <Loader class="text-primary size-4 animate-spin" />
              正在本地识别…
            </div>
          </div>
        </div>
        <div class="text-muted-foreground flex flex-wrap items-center gap-2 text-[11px]">
          <span class="max-w-full truncate font-mono" :title="fileName">{{ fileName }}</span>
          <template v-if="result">
            <Badge variant="secondary" class="font-mono">{{ result.width }} × {{ result.height }}</Badge>
            <Badge variant="outline">检测到 {{ result.nHeads }} 个头</Badge>
          </template>
          <span v-else-if="!recognizing && !itemError">置入图片后会自动进行本地识别；首次加载模型约需数秒。</span>
        </div>
        <Alert v-if="itemError" variant="destructive">
          <Info />
          <AlertTitle>识别失败</AlertTitle>
          <AlertDescription>{{ itemError }}</AlertDescription>
        </Alert>
        <Alert v-else-if="result && result.nHeads === 0">
          <Info />
          <AlertTitle>未检测到头部</AlertTitle>
          <AlertDescription>已使用整图兜底识别。无脸图、远景或非人形角色可能无法可靠识别。</AlertDescription>
        </Alert>
        <p v-else-if="result && result.nHeads > 1" class="text-muted-foreground text-[11px]">
          检测到多个头部，可点击检测框或右侧标签切换查看每个头的候选。
        </p>
      </template>
    </CardContent>
  </Card>
</template>
