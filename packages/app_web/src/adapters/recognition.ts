import {
  recognizeCloudCrop,
  recognizeCloudImage,
  type RecognitionAdapter,
  type RecognitionCandidate,
  type RecognitionCropRequest,
  type RecognitionImageRequest,
  type RecognitionModelStatus,
} from "@app/core/adapters/recognition"

import { getImagePreviewUrl, readImageFile, registerImageFile, registerImageFiles, supportedImages } from "./imageSource"

const emptyModelStatus = (): RecognitionModelStatus => ({
  state: "notInstalled",
  installed: false,
  version: null,
  targetVersion: null,
  resourceRoot: "",
  modelDir: null,
  currentFile: null,
  downloadedBytes: 0,
  totalBytes: 0,
  filesCompleted: 0,
  filesTotal: 0,
  error: null,
  manifestUrl: "",
  installedFiles: [],
  installedVersions: [],
})

const cloudUnavailable = (): Promise<never> => Promise.reject(new Error("云端推理适配器不支持本地推理管理操作"))

/**
 * 通过隐藏的 file input 选择本地图片文件
 * @param multiple 是否允许多选
 */
const pickImageFiles = (multiple: boolean): Promise<File[] | null> =>
  new Promise((resolve) => {
    const input = document.createElement("input")
    input.type = "file"
    input.multiple = multiple
    input.accept = "image/png,image/jpeg,image/webp,image/bmp,image/gif"
    input.style.display = "none"
    let settled = false
    const finish = (files: File[] | null) => {
      if (settled) return
      settled = true
      input.remove()
      window.removeEventListener("focus", onFocus)
      resolve(files)
    }
    const onFocus = () => {
      // 部分浏览器在取消文件选择时不触发 change/cancel，回到窗口焦点后做一次兜底
      window.setTimeout(() => {
        if (!settled && !input.files?.length) finish(null)
      }, 100)
    }
    input.addEventListener(
      "change",
      () => {
        const files = supportedImages(input.files)
        finish(files.length ? files : null)
      },
      { once: true }
    )
    input.addEventListener("cancel", () => finish(null), { once: true })
    window.addEventListener("focus", onFocus, { once: true })
    document.body.appendChild(input)
    input.click()
  })

/**
 * Web 端云端识别适配器
 * - 识别页通过虚拟路径（web-image/...）管理本地 File，选图/拖入后上传整图（mode=image）到服务端
 * - 服务端检测头部并外扩裁剪后返回完整识别结果；图片只在服务端内存中处理，不落盘
 * - 不提供本地推理，本地模型管理操作均不可用
 */
export const createWebRecognitionAdapter = (): RecognitionAdapter => ({
  kind: "cloud",
  supported: true,
  localInferenceAvailable: false,
  cloudInferenceAvailable: true,
  resourceFolderSelectionAvailable: false,
  directoryScanAvailable: false,
  multiSelectAvailable: true,
  maxImageCount: 3000,
  localMaxImageMb: 100,
  cloudMaxImageMb: 10,
  getModelStatus: async () => emptyModelStatus(),
  installModel: cloudUnavailable,
  listVersions: cloudUnavailable,
  applyVersion: cloudUnavailable,
  removeVersion: cloudUnavailable,
  cancelInstall: async () => {},
  removeModel: cloudUnavailable,
  subscribeModelEvents: async () => () => {},
  pickDirectory: async () => null,
  getDefaultResourcePath: async () => "",
  openResourceFolder: cloudUnavailable,
  setResourceRoot: cloudUnavailable,
  pickImagePath: async () => {
    const files = await pickImageFiles(false)
    return files?.length ? registerImageFile(files[0]!) : null
  },
  pickImagePaths: async () => {
    const files = await pickImageFiles(true)
    return files?.length ? registerImageFiles(files) : null
  },
  pickImageDirectory: async () => null,
  scanImages: cloudUnavailable,
  getImagePreviewUrl,
  subscribeImageDrag: async (handlers) => {
    let dragDepth = 0
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files")
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      dragDepth += 1
      handlers.onDragActive(true)
    }
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"
    }
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return
      dragDepth = Math.max(0, dragDepth - 1)
      if (dragDepth === 0) handlers.onDragActive(false)
    }
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      dragDepth = 0
      handlers.onDragActive(false)
      const files = supportedImages(event.dataTransfer?.files ?? null)
      if (files.length) handlers.onDrop(registerImageFiles(files))
    }
    document.addEventListener("dragenter", onDragEnter)
    document.addEventListener("dragover", onDragOver)
    document.addEventListener("dragleave", onDragLeave)
    document.addEventListener("drop", onDrop)
    return () => {
      document.removeEventListener("dragenter", onDragEnter)
      document.removeEventListener("dragover", onDragOver)
      document.removeEventListener("dragleave", onDragLeave)
      document.removeEventListener("drop", onDrop)
    }
  },
  recognizeImage: cloudUnavailable,
  recognizeCrop: (request: RecognitionCropRequest): Promise<RecognitionCandidate[]> => recognizeCloudCrop(request),
  readImageFile,
  recognizeImageFile: (request: RecognitionImageRequest, topK?: number) => recognizeCloudImage(request, topK),
})
