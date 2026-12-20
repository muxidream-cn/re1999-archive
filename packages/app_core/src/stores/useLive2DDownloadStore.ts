import { defineStore } from "pinia"
import { toast } from "vue-sonner"

import {
  getLive2DAdapter,
  type Live2DDownloadJob,
  type Live2DDownloadProgress,
  type Live2DDownloadRemovedEvent,
  type StartLive2DDownloadRequest,
} from "@app/core/adapters/live2d"

const getErrorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

const normalizeRoot = (value: string) => value.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()

const needsCleanupConfirm = (job: Live2DDownloadJob) => job.status === "running" || job.status === "interrupted" || job.status === "failed"

export interface Live2DCompletedEvent {
  seq: number
  jobId: string
  root: string
  modelPath: string
  modelName: string
}

let unsubscribeEvents: (() => void) | null = null
let subscribePromise: Promise<void> | null = null

export const useLive2DDownloadStore = defineStore("Live2DDownloadStore", () => {
  const jobs = ref<Record<string, Live2DDownloadJob>>({})
  const detailOpen = ref(false)
  const detailJobId = ref("")
  const cancelConfirmJobId = ref("")
  const cancellingJobId = ref("")
  const resumingJobIds = ref<string[]>([])
  const dismissedToastIds = ref<string[]>([])
  const initialized = ref(false)
  const syncing = ref(false)
  const initializationError = ref("")
  const lastCompleted = ref<Live2DCompletedEvent | null>(null)

  let lastRoot = ""
  let completionSeq = 0

  const jobList = computed(() => Object.values(jobs.value).sort((left, right) => right.createdAt - left.createdAt))
  const cancelConfirmJob = computed(() => (cancelConfirmJobId.value ? (jobs.value[cancelConfirmJobId.value] ?? null) : null))
  const detailJob = computed(() => (detailJobId.value ? (jobs.value[detailJobId.value] ?? null) : null))

  const clearDismissed = (jobId: string) => {
    if (!dismissedToastIds.value.includes(jobId)) return
    dismissedToastIds.value = dismissedToastIds.value.filter((id) => id !== jobId)
  }

  const markToastDismissed = (jobId: string) => {
    if (!dismissedToastIds.value.includes(jobId)) dismissedToastIds.value = [...dismissedToastIds.value, jobId]
  }

  const closeDetail = () => {
    detailOpen.value = false
  }

  const upsertJob = (job: Live2DDownloadJob, allowCompletionEvent = true) => {
    const previous = jobs.value[job.id]
    jobs.value = { ...jobs.value, [job.id]: job }
    if (job.status === "running" || job.status === "interrupted") clearDismissed(job.id)
    if (allowCompletionEvent && job.status === "completed" && previous?.status !== "completed") {
      completionSeq += 1
      lastCompleted.value = {
        seq: completionSeq,
        jobId: job.id,
        root: job.root,
        modelPath: job.modelPath,
        modelName: job.modelName,
      }
    }
  }

  const mergeJob = (job: Live2DDownloadJob) => {
    const current = jobs.value[job.id]
    if (current && current.updatedAt > job.updatedAt) return
    upsertJob(job, false)
  }

  const applyProgress = (progress: Live2DDownloadProgress) => {
    const current = jobs.value[progress.jobId]
    if (!current) return
    upsertJob(
      {
        ...current,
        status: progress.status,
        completedFiles: progress.completedFiles,
        totalFiles: progress.totalFiles,
        bytesDownloaded: progress.bytesDownloaded,
        totalBytes: progress.totalBytes,
        currentFile: progress.currentFile,
        error: progress.error,
        updatedAt: Date.now(),
      },
      true
    )
  }

  const removeJobLocally = (jobId: string) => {
    if (jobs.value[jobId]) {
      const next = { ...jobs.value }
      delete next[jobId]
      jobs.value = next
    }
    if (cancelConfirmJobId.value === jobId) cancelConfirmJobId.value = ""
    if (detailJobId.value === jobId) {
      detailOpen.value = false
      detailJobId.value = ""
    }
  }

  const handleRemoved = (event: Live2DDownloadRemovedEvent) => {
    removeJobLocally(event.jobId)
    clearDismissed(event.jobId)
  }

  const subscribeEvents = async () => {
    if (unsubscribeEvents) return
    if (!subscribePromise) {
      subscribePromise = getLive2DAdapter()
        .subscribeDownloadEvents({
          onProgress: applyProgress,
          onJob: (job) => upsertJob(job, true),
          onRemoved: handleRemoved,
        })
        .then((unsubscribe) => {
          unsubscribeEvents = unsubscribe
        })
        .catch((error) => {
          subscribePromise = null
          throw error
        })
    }
    await subscribePromise
  }

  const resumeJob = async (jobId: string, silent = false) => {
    const job = jobs.value[jobId]
    if (!job || resumingJobIds.value.includes(jobId)) return null
    resumingJobIds.value = [...resumingJobIds.value, jobId]
    clearDismissed(jobId)
    try {
      const snapshot = await getLive2DAdapter().resumeDownloadJob(job.root, jobId)
      upsertJob(snapshot, true)
      return snapshot
    } catch (error) {
      const message = getErrorMessage(error)
      const latest = jobs.value[jobId]
      if (latest) upsertJob({ ...latest, error: message, updatedAt: Date.now() }, false)
      if (!silent) toast.error(message)
      console.error("恢复 Live2D 下载任务失败:", error)
      return null
    } finally {
      resumingJobIds.value = resumingJobIds.value.filter((id) => id !== jobId)
    }
  }

  const syncRoot = async (root: string) => {
    const trimmed = root.trim()
    if (!trimmed || !getLive2DAdapter().canDownloadRemote) return
    syncing.value = true
    initializationError.value = ""
    try {
      const list = await getLive2DAdapter().listDownloadJobs(trimmed)
      for (const job of list) mergeJob(job)
      const normalizedRoot = normalizeRoot(trimmed)
      for (const job of list) {
        if (job.status === "interrupted" && normalizeRoot(job.root) === normalizedRoot) {
          void resumeJob(job.id, true)
        }
      }
    } catch (error) {
      initializationError.value = getErrorMessage(error)
      console.error("同步 Live2D 后台下载任务失败:", error)
    } finally {
      syncing.value = false
    }
  }

  const initialize = async (root: string) => {
    const adapter = getLive2DAdapter()
    if (!adapter.canDownloadRemote) return
    try {
      await subscribeEvents()
      initialized.value = true
    } catch (error) {
      initializationError.value = getErrorMessage(error)
      console.error("订阅 Live2D 下载事件失败:", error)
    }
    const normalizedRoot = normalizeRoot(root)
    if (normalizedRoot && normalizedRoot !== lastRoot) {
      lastRoot = normalizedRoot
      await syncRoot(root)
    }
  }

  const startJob = async (request: StartLive2DDownloadRequest) => {
    const job = await getLive2DAdapter().startDownloadJob(request)
    clearDismissed(job.id)
    upsertJob(job, false)
    void subscribeEvents().catch((error) => console.error("订阅 Live2D 下载事件失败:", error))
    return job
  }

  const openDetail = (jobId: string) => {
    if (!jobs.value[jobId]) return
    detailJobId.value = jobId
    detailOpen.value = true
  }

  const requestCloseDetail = () => {
    const job = detailJob.value
    if (!job) {
      closeDetail()
      return
    }
    if (needsCleanupConfirm(job)) {
      cancelConfirmJobId.value = job.id
      return
    }
    closeDetail()
  }

  const requestCloseToast = (jobId: string) => {
    const job = jobs.value[jobId]
    if (!job) return
    if (needsCleanupConfirm(job)) {
      cancelConfirmJobId.value = jobId
      return
    }
    markToastDismissed(jobId)
  }

  const requestStopJob = (jobId: string) => {
    if (jobs.value[jobId]) cancelConfirmJobId.value = jobId
  }

  const cancelStopRequest = () => {
    cancelConfirmJobId.value = ""
  }

  const confirmStopJob = async () => {
    const jobId = cancelConfirmJobId.value
    const job = jobId ? jobs.value[jobId] : null
    if (!jobId || !job) {
      cancelConfirmJobId.value = ""
      return
    }
    if (cancellingJobId.value) return
    cancellingJobId.value = jobId
    try {
      await getLive2DAdapter().cancelDownloadJob(job.root, jobId)
      markToastDismissed(jobId)
      removeJobLocally(jobId)
      cancelConfirmJobId.value = ""
      toast.success("已停止下载并清理未完成内容")
    } catch (error) {
      const message = getErrorMessage(error)
      toast.error(message)
      console.error("停止并清理 Live2D 下载任务失败:", error)
    } finally {
      if (cancellingJobId.value === jobId) cancellingJobId.value = ""
    }
  }

  const refreshJobDetail = async (jobId: string) => {
    const job = jobs.value[jobId]
    if (!job) throw new Error("下载任务不存在或已结束")
    const snapshot = await getLive2DAdapter().getDownloadJob(job.root, jobId)
    upsertJob(snapshot, false)
    return snapshot
  }

  const dispose = () => {
    unsubscribeEvents?.()
    unsubscribeEvents = null
    subscribePromise = null
  }

  return {
    jobs,
    jobList,
    detailOpen,
    detailJobId,
    detailJob,
    cancelConfirmJobId,
    cancelConfirmJob,
    cancellingJobId,
    resumingJobIds,
    dismissedToastIds,
    initialized,
    syncing,
    initializationError,
    lastCompleted,
    initialize,
    syncRoot,
    startJob,
    openDetail,
    closeDetail,
    requestCloseDetail,
    requestCloseToast,
    requestStopJob,
    markToastDismissed,
    cancelStopRequest,
    confirmStopJob,
    resumeJob,
    refreshJobDetail,
    dispose,
  }
})
