<script setup lang="ts">
import { CircleAlert, Loader, Square } from "@lucide/vue"

import { useLive2DDownloadStore } from "@app/core/stores/useLive2DDownloadStore"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Button } from "@shadcn/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@shadcn/ui/dialog"

const store = useLive2DDownloadStore()

const open = computed({
  get: () => Boolean(store.cancelConfirmJob),
  set: (value: boolean) => {
    if (!value && !store.cancellingJobId) store.cancelStopRequest()
  },
})

const job = computed(() => store.cancelConfirmJob)
const cancelling = computed(() => Boolean(store.cancellingJobId))

const confirmStop = async () => {
  await store.confirmStopJob()
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="border-border/60 bg-card/95 gap-0 p-0 backdrop-blur-2xl sm:max-w-[460px]"
      @pointer-down-outside.prevent
      @escape-key-down.prevent
    >
      <div class="border-border/60 from-destructive/15 via-card/90 to-card/95 border-b bg-gradient-to-br px-5 py-4 text-left">
        <div class="flex items-start gap-3">
          <div class="bg-destructive/15 text-destructive ring-destructive/25 flex size-10 shrink-0 items-center justify-center rounded-xl ring-1">
            <CircleAlert class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <DialogHeader class="gap-1">
              <DialogTitle class="text-base font-semibold tracking-tight">停止下载并清除未完成内容？</DialogTitle>
              <DialogDescription class="text-muted-foreground text-xs leading-relaxed">
                该操作会停止当前后台任务，并删除该任务尚未提交的暂存文件与断点续传数据。
              </DialogDescription>
            </DialogHeader>
          </div>
        </div>
      </div>

      <div class="flex flex-col gap-3 px-5 py-4">
        <div v-if="job" class="border-border/60 bg-muted/20 rounded-xl border px-3 py-2.5 text-left">
          <p class="truncate font-mono text-xs font-medium">{{ job.modelPath }}</p>
          <p class="text-muted-foreground mt-0.5 truncate font-mono text-[11px]" :title="job.targetPath">
            {{ job.targetPath }}
          </p>
        </div>

        <Alert variant="destructive" class="bg-destructive/5">
          <CircleAlert />
          <AlertTitle class="text-xs">不会影响已安装模型和其他任务</AlertTitle>
          <AlertDescription class="text-[11px] leading-relaxed">
            已完整提交到资源目录的模型不会被删除；其他并行下载任务和它们各自的暂存内容也会保留。 确认后无法继续此任务的断点续传，需要重新开始下载。
          </AlertDescription>
        </Alert>
      </div>

      <DialogFooter class="border-border/60 bg-card/80 border-t px-5 py-3">
        <Button variant="outline" size="sm" :disabled="cancelling" @click="store.cancelStopRequest()">继续下载</Button>
        <Button variant="destructive" size="sm" :disabled="cancelling" @click="confirmStop">
          <Loader v-if="cancelling" class="size-3.5 animate-spin" />
          <Square v-else class="size-3.5" />
          停止并清除
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
