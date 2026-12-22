import {
  recognizeCloudCrop,
  recognizeCloudImage,
  type RecognitionAdapter,
  type RecognitionCandidate,
  type RecognitionCropRequest,
  type RecognitionImageRequest,
  type RecognitionModelStatus,
} from "@app/core/adapters/recognition"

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

const cloudUnavailable = (): Promise<never> => Promise.reject(new Error("云端识别适配器不支持本地模型管理操作"))

/**
 * Web 端云端识别适配器
 * - 模式一（`recognizeCrop`）：只上传裁切后的头像，返回候选角色列表
 * - 模式二（`recognizeImageFile`）：上传整图，服务端检测头部并外扩裁剪后返回完整识别结果
 * - 图片只在服务端内存中处理，不落盘；页面接入云端分支前保持 `supported: false`
 */
export const createWebRecognitionAdapter = (): RecognitionAdapter => ({
  kind: "cloud",
  supported: false,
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
  pickImagePath: async () => null,
  pickImageDirectory: async () => null,
  scanImages: cloudUnavailable,
  getImagePreviewUrl: (path) => path,
  subscribeImageDrag: async () => () => {},
  recognizeImage: cloudUnavailable,
  recognizeCrop: (request: RecognitionCropRequest): Promise<RecognitionCandidate[]> => recognizeCloudCrop(request),
  recognizeImageFile: (request: RecognitionImageRequest, topK?: number) => recognizeCloudImage(request, topK),
})
