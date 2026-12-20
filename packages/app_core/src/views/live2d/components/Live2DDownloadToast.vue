<script setup lang="ts">
import { Check, CircleAlert, Clock, Loader, X } from "@lucide/vue"

import { useLive2DDownloadStore } from "@app/core/stores/useLive2DDownloadStore"
import { formatLive2DBytes, getLive2DDownloadPercent, getLive2DDownloadStatusLabel } from "@app/core/utils/live2dDownload"

const props = defineProps<{
  jobId: string
  onCloseToast?: () => void
  isPaused?: boolean
}>()

const store = useLive2DDownloadStore()

const job = computed(() => store.jobs[props.jobId] ?? null)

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

const progressPercent = computed(() => {
  const current = job.value
  if (!current) return 0
  return getLive2DDownloadPercent(current)
})

const statusDetail = computed(() => {
  const current = job.value
  if (!current) return ""
  if (current.status === "completed") return `已保存到 ${current.targetPath}`
  if (current.status === "failed") return current.error ?? "部分文件下载失败，点击查看失败项"
  if (current.status === "interrupted") return "应用退出时任务中断，点击查看或继续"
  if (current.status === "committing") return "所有文件已下载，正在提交到资源目录"
  return current.currentFile ? `当前：${current.currentFile}` : "正在准备文件清单…"
})

const closeToast = () => {
  store.requestCloseToast(props.jobId)
  if (!store.cancelConfirmJobId && store.dismissedToastIds.includes(props.jobId)) {
    props.onCloseToast?.()
    return
  }
  if (job.value?.status === "committing") props.onCloseToast?.()
}

const openDetail = () => {
  store.openDetail(props.jobId)
}
</script>

<template>
  <div
    v-if="job"
    class="bg-card/95 text-card-foreground border-border/70 relative w-[340px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border shadow-[0_18px_55px_-22px_rgba(99,102,241,0.85)] backdrop-blur-2xl"
  >
    <div class="from-primary/18 pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b via-transparent to-transparent" />
    <button
      type="button"
      class="group hover:bg-muted/20 focus-visible:ring-primary/60 relative flex w-full flex-col gap-2.5 p-3.5 pr-11 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
      aria-label="打开 Live2D 下载任务详情"
      @click="openDetail"
    >
      <span class="flex items-start gap-2.5">
        <span class="flex size-8 shrink-0 items-center justify-center rounded-lg border" :class="statusTone">
          <Loader v-if="job.status === 'running' || job.status === 'committing'" class="size-4 animate-spin" />
          <Check v-else-if="job.status === 'completed'" class="size-4" />
          <Clock v-else-if="job.status === 'interrupted'" class="size-4" />
          <CircleAlert v-else class="size-4" />
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex items-center justify-between gap-2">
            <span class="truncate font-mono text-xs font-semibold">{{ job.modelPath }}</span>
            <span class="shrink-0 rounded-full border px-1.5 py-0.5 text-[10px]" :class="statusTone">
              {{ getLive2DDownloadStatusLabel(job.status) }}
            </span>
          </span>
          <span class="text-muted-foreground mt-0.5 block truncate text-[11px]">
            {{ statusDetail }}
          </span>
        </span>
      </span>

      <span class="flex flex-col gap-1.5">
        <span class="bg-muted/80 block h-1.5 w-full overflow-hidden rounded-full">
          <span
            class="block h-full rounded-full transition-[width] duration-300"
            :class="job.status === 'failed' ? 'bg-destructive' : job.status === 'completed' ? 'bg-emerald-400' : 'bg-primary'"
            :style="{ width: `${progressPercent}%` }"
          />
        </span>
        <span class="text-muted-foreground flex items-center justify-between gap-2 text-[10px]">
          <span class="font-mono">{{ job.completedFiles }}/{{ job.totalFiles }} 个文件</span>
          <span class="font-mono">
            {{ progressPercent }}% · {{ formatLive2DBytes(job.bytesDownloaded) }}
            <template v-if="job.totalBytes > 0"> / {{ formatLive2DBytes(job.totalBytes) }}</template>
          </span>
        </span>
      </span>
    </button>

    <button
      type="button"
      class="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-primary/60 absolute top-2.5 right-2.5 flex size-6 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none"
      aria-label="关闭下载通知"
      @click.stop="closeToast"
    >
      <X class="size-3.5" />
    </button>
  </div>
</template>
