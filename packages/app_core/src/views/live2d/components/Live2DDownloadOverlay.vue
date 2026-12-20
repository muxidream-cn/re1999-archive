<script setup lang="ts">
import { toast } from "vue-sonner"

import useSettings from "@app/core/hooks/useSettings"
import { useLive2DDownloadStore } from "@app/core/stores/useLive2DDownloadStore"

import Live2DDownloadCancelDialog from "./Live2DDownloadCancelDialog.vue"
import Live2DDownloadDetailDialog from "./Live2DDownloadDetailDialog.vue"
import Live2DDownloadToast from "./Live2DDownloadToast.vue"

const settings = useSettings()
const store = useLive2DDownloadStore()

const resourcePath = computed(() => settings.getValue("live2d.resourcePath") ?? "")

const activeToastIds = new Map<string, string>()
const dismissTimers = new Map<string, ReturnType<typeof setTimeout>>()

const dismissToastNow = (jobId: string) => {
  const toastId = activeToastIds.get(jobId)
  if (toastId) toast.dismiss(toastId)
  activeToastIds.delete(jobId)
  const timer = dismissTimers.get(jobId)
  if (timer) clearTimeout(timer)
  dismissTimers.delete(jobId)
}

const syncToasts = () => {
  const jobs = store.jobs
  for (const jobId of [...activeToastIds.keys()]) {
    if (!jobs[jobId] || store.dismissedToastIds.includes(jobId)) dismissToastNow(jobId)
  }
  for (const job of Object.values(jobs)) {
    if (store.dismissedToastIds.includes(job.id)) continue
    if (!activeToastIds.has(job.id)) {
      const toastId = `live2d-download-${job.id}`
      activeToastIds.set(job.id, toastId)
      toast.custom(Live2DDownloadToast, {
        id: toastId,
        componentProps: { jobId: job.id },
        duration: Number.POSITIVE_INFINITY,
        dismissible: false,
        important: true,
      })
    }
    if (job.status === "completed" && !dismissTimers.has(job.id)) {
      const timer = setTimeout(() => {
        dismissToastNow(job.id)
        store.markToastDismissed(job.id)
      }, 6000)
      dismissTimers.set(job.id, timer)
    }
  }
}

watch(() => store.jobs, syncToasts, { immediate: true })
watch(() => store.dismissedToastIds, syncToasts, { deep: true })

watch(
  resourcePath,
  (root) => {
    void store.initialize(root)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  for (const timer of dismissTimers.values()) clearTimeout(timer)
  dismissTimers.clear()
  for (const toastId of activeToastIds.values()) toast.dismiss(toastId)
  activeToastIds.clear()
  store.dispose()
})
</script>

<template>
  <Live2DDownloadDetailDialog />
  <Live2DDownloadCancelDialog />
</template>
