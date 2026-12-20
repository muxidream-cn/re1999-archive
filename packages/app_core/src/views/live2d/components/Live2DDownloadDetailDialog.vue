<script setup lang="ts">
import { Check, CircleAlert, Clock, Download, FileText, Loader, RefreshCcw, RotateCcw, Square, X } from "@lucide/vue"

import { useLive2DDownloadStore } from "@app/core/stores/useLive2DDownloadStore"
import { formatLive2DBytes, getLive2DDownloadPercent, getLive2DDownloadStatusLabel } from "@app/core/utils/live2dDownload"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@shadcn/ui/dialog"
import { ScrollArea } from "@shadcn/ui/scroll-area"

import type { Live2DDownloadFileState } from "@app/core/adapters/live2d"

const store = useLive2DDownloadStore()

const loadingDetail = ref(false)
const detailError = ref("")
let detailSeed = 0

const open = computed({
  get: () => store.detailOpen && Boolean(store.detailJob),
  set: (value: boolean) => {
    if (!value) store.requestCloseDetail()
  },
})

const job = computed(() => store.detailJob)
const resuming = computed(() => Boolean(job.value && store.resumingJobIds.includes(job.value.id)))

const progressPercent = computed(() => {
  const current = job.value
  if (!current) return 0
  return getLive2DDownloadPercent(current)
})

const failedFiles = computed(() => job.value?.files.filter((file) => file.state === "failed") ?? [])

const statusTone = computed(() => {
  switch (job.value?.status) {
    case "completed":
      return "border-emerald-400/25 bg-emerald-500/10 text-emerald-300"
    case "failed":
      return "border-destructive/30 bg-destructive/10 text-destructive"
    case "interrupted":
      return "border-amber-400/25 bg-amber-500/10 text-amber-300"
    default:
      return "border-primary/25 bg-primary/10 text-primary"
  }
})

const canRetry = computed(() => job.value?.status === "failed" || job.value?.status === "interrupted")
const canCleanup = computed(
  () => Boolean(job.value) && (job.value?.status === "running" || job.value?.status === "interrupted" || job.value?.status === "failed")
)

const fileStateLabel = (state: Live2DDownloadFileState) => {
  switch (state) {
    case "pending":
      return "等待中"
    case "downloading":
      return "下载中"
    case "completed":
      return "已下载"
    case "failed":
      return "下载失败"
    case "committed":
      return "已提交"
    default:
      return state
  }
}

const fileStateTone = (state: Live2DDownloadFileState) => {
  switch (state) {
    case "failed":
      return "text-destructive"
    case "completed":
      return "text-primary"
    case "committed":
      return "text-emerald-400"
    case "downloading":
      return "text-primary"
    default:
      return "text-muted-foreground"
  }
}

const loadDetail = async (jobId: string) => {
  const seed = ++detailSeed
  loadingDetail.value = true
  detailError.value = ""
  try {
    await store.refreshJobDetail(jobId)
  } catch (error) {
    if (seed !== detailSeed) return
    detailError.value = error instanceof Error ? error.message : String(error)
    console.error("刷新 Live2D 下载任务详情失败:", error)
  } finally {
    if (seed === detailSeed) loadingDetail.value = false
  }
}

watch(
  () => [store.detailOpen, store.detailJobId] as const,
  ([visible, jobId]) => {
    if (!visible || !jobId) {
      detailSeed += 1
      loadingDetail.value = false
      detailError.value = ""
      return
    }
    void loadDetail(jobId)
  },
  { immediate: true }
)

const retryJob = async () => {
  if (!job.value || resuming.value) return
  await store.resumeJob(job.value.id)
  if (store.detailOpen && store.detailJobId) void loadDetail(store.detailJobId)
}

onBeforeUnmount(() => {
  detailSeed += 1
})
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      :show-close-button="false"
      class="border-border/60 bg-card/95 max-h-[88vh] gap-0 overflow-hidden p-0 shadow-[0_28px_90px_-36px_rgba(99,102,241,0.75)] backdrop-blur-2xl sm:max-w-[700px]"
    >
      <div class="border-border/60 from-primary/15 via-card/90 to-card/95 relative border-b bg-gradient-to-br px-5 py-4">
        <div class="flex items-start gap-3 text-left">
          <div class="flex size-10 shrink-0 items-center justify-center rounded-xl ring-1" :class="statusTone">
            <Loader v-if="job?.status === 'running' || job?.status === 'committing'" class="size-5 animate-spin" />
            <Check v-else-if="job?.status === 'completed'" class="size-5" />
            <Clock v-else-if="job?.status === 'interrupted'" class="size-5" />
            <CircleAlert v-else class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <DialogHeader class="gap-1">
              <div class="flex flex-wrap items-center gap-2">
                <DialogTitle class="truncate font-mono text-sm font-semibold tracking-tight">
                  {{ job?.modelPath ?? "下载任务详情" }}
                </DialogTitle>
                <Badge v-if="job" variant="outline" class="h-5 border-current px-1.5 text-[10px]" :class="statusTone">
                  {{ getLive2DDownloadStatusLabel(job.status) }}
                </Badge>
                <Loader v-if="loadingDetail" class="text-muted-foreground size-3.5 animate-spin" />
              </div>
              <DialogDescription class="text-muted-foreground text-xs leading-relaxed">
                后台任务逐文件进度、失败原因与断点续传状态；关闭未完成任务前会确认是否停止并清理。
              </DialogDescription>
            </DialogHeader>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="关闭下载详情" @click="store.requestCloseDetail()">
            <X />
          </Button>
        </div>
      </div>

      <div v-if="job" class="flex max-h-[64vh] flex-col gap-3 overflow-y-auto px-5 py-4">
        <div class="border-border/60 bg-muted/20 flex flex-col gap-1 rounded-xl border px-3 py-2.5 text-left text-[11px]">
          <p class="text-muted-foreground truncate font-mono" :title="`${job.source.owner}/${job.source.repo}@${job.source.branch}`">
            来源：{{ job.source.owner }}/{{ job.source.repo }} · {{ job.source.branch }} · {{ job.source.rolesPath }}
          </p>
          <p class="truncate font-mono" :title="job.targetPath">目标：{{ job.targetPath }}</p>
        </div>

        <div class="border-border/60 bg-background/40 flex flex-col gap-2 rounded-xl border p-3 text-left">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium">整体进度</span>
            <span class="text-primary font-mono text-xs font-semibold">{{ progressPercent }}%</span>
          </div>
          <div class="bg-muted h-2 w-full overflow-hidden rounded-full">
            <div
              class="h-full rounded-full transition-[width] duration-300"
              :class="job.status === 'failed' ? 'bg-destructive' : job.status === 'completed' ? 'bg-emerald-400' : 'bg-primary'"
              :style="{ width: `${progressPercent}%` }"
            />
          </div>
          <div class="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span class="font-mono">{{ job.completedFiles }}/{{ job.totalFiles }} 个文件</span>
            <span class="font-mono">
              {{ formatLive2DBytes(job.bytesDownloaded) }}
              <template v-if="job.totalBytes > 0"> / {{ formatLive2DBytes(job.totalBytes) }}</template>
            </span>
          </div>
          <div v-if="job.status === 'running'" class="text-muted-foreground truncate font-mono text-[11px]" :title="job.currentFile ?? ''">
            {{ job.currentFile ? `当前文件：${job.currentFile}` : "正在准备下载…" }}
          </div>
          <p v-if="job.status === 'interrupted'" class="text-[11px] leading-relaxed text-amber-300/90">
            上次应用退出或任务被中断。点击“继续下载”将跳过已完成文件，并从已下载的字节位置继续续传。
          </p>
          <p v-if="job.status === 'committing'" class="text-primary text-[11px] leading-relaxed">
            所有文件已下载完成，正在提交到目标资源目录；提交阶段暂不可取消。
          </p>
        </div>

        <Alert v-if="job.error || detailError" variant="destructive" class="bg-destructive/5">
          <CircleAlert />
          <AlertTitle class="text-xs">{{ job.status === "failed" ? "下载任务未完成" : "任务提示" }}</AlertTitle>
          <AlertDescription class="text-[11px] leading-relaxed break-words">
            <p v-if="job.error">{{ job.error }}</p>
            <p v-if="detailError">{{ detailError }}</p>
            <p v-if="failedFiles.length > 0" class="mt-1">失败文件 {{ failedFiles.length }} 个，可点击“重试未完成项”仅重试失败或未完成文件。</p>
          </AlertDescription>
        </Alert>

        <div class="flex items-center justify-between gap-2">
          <p class="text-xs font-medium">文件明细</p>
          <p class="text-muted-foreground text-[11px]">共 {{ job.files.length }} 个文件</p>
        </div>

        <ScrollArea class="border-border/60 bg-background/30 h-64 rounded-xl border p-1.5">
          <div class="flex flex-col gap-1 pr-2">
            <div
              v-for="file in job.files"
              :key="file.relativePath"
              class="border-border/40 bg-card/35 flex flex-col gap-1 rounded-lg border px-2.5 py-2 text-left"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="flex min-w-0 items-center gap-2">
                  <FileText class="size-3.5 shrink-0" :class="fileStateTone(file.state)" />
                  <span class="truncate font-mono text-[11px]" :title="file.relativePath">{{ file.relativePath }}</span>
                </div>
                <span class="shrink-0 font-mono text-[10px]" :class="fileStateTone(file.state)">
                  {{ fileStateLabel(file.state) }}
                </span>
              </div>
              <div class="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px]">
                <span v-if="file.totalBytes > 0"> {{ formatLive2DBytes(file.downloadedBytes) }} / {{ formatLive2DBytes(file.totalBytes) }} </span>
                <span v-else-if="file.downloadedBytes > 0">{{ formatLive2DBytes(file.downloadedBytes) }}</span>
                <span v-if="file.attempts > 0">尝试 {{ file.attempts }} 次</span>
              </div>
              <p v-if="file.error" class="text-destructive text-[10px] leading-relaxed break-words">{{ file.error }}</p>
            </div>
          </div>
        </ScrollArea>
      </div>

      <DialogFooter class="border-border/60 bg-card/80 border-t px-5 py-3">
        <Button
          v-if="canCleanup"
          variant="outline"
          size="sm"
          class="text-destructive border-destructive/30 hover:text-destructive"
          :disabled="Boolean(store.cancellingJobId)"
          @click="store.requestStopJob(job!.id)"
        >
          <Square class="size-3.5" />
          停止并清除
        </Button>
        <div class="flex-1" />
        <Button variant="outline" size="sm" @click="store.requestCloseDetail()">关闭</Button>
        <Button v-if="job && canRetry" size="sm" :disabled="resuming" @click="retryJob">
          <Loader v-if="resuming" class="size-3.5 animate-spin" />
          <RotateCcw v-else class="size-3.5" />
          {{ job.status === "interrupted" ? "继续下载" : "重试未完成项" }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
