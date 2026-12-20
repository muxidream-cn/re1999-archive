import type { Live2DDownloadStatus } from "@app/core/adapters/live2d"

export const getLive2DDownloadStatusLabel = (status: Live2DDownloadStatus): string => {
  switch (status) {
    case "running":
      return "下载中"
    case "interrupted":
      return "已中断"
    case "failed":
      return "下载失败"
    case "committing":
      return "正在提交"
    case "completed":
      return "已完成"
    default:
      return status
  }
}

export const getLive2DDownloadPercent = (input: {
  status: Live2DDownloadStatus
  completedFiles: number
  totalFiles: number
  bytesDownloaded: number
  totalBytes: number
}): number => {
  if (input.status === "completed" || input.status === "committing") return 100
  if (input.totalBytes > 0) {
    return Math.min(100, Math.max(0, Math.round((input.bytesDownloaded / input.totalBytes) * 100)))
  }
  if (input.totalFiles > 0) {
    return Math.min(100, Math.max(0, Math.round((input.completedFiles / input.totalFiles) * 100)))
  }
  return 0
}

export const formatLive2DBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
