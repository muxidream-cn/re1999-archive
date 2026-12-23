import { resolveRecognitionCapabilities } from "./capabilities"

import type { RecognitionAdapter, RecognitionModelStatus } from "./type"

export { CLOUD_RECOGNITION_TIMEOUT, recognizeCloudCrop, recognizeCloudImage, uploadCloudRecognition } from "./cloud"
export type { CloudRecognitionCropData, CloudRecognitionImageData } from "./cloud"
export { DEFAULT_CLOUD_MAX_IMAGE_MB, DEFAULT_LOCAL_MAX_IMAGE_MB, DEFAULT_MAX_IMAGE_COUNT, resolveRecognitionCapabilities } from "./capabilities"
export type { RecognitionCapabilities } from "./capabilities"
export type {
  RecognitionAdapter,
  RecognitionAdapterKind,
  RecognitionBBox,
  RecognitionCandidate,
  RecognitionCropRequest,
  RecognitionHead,
  RecognitionImageDragHandlers,
  RecognitionImageRequest,
  RecognitionInstalledVersion,
  RecognitionModelEvent,
  RecognitionModelEventHandlers,
  RecognitionModelFileStatus,
  RecognitionModelState,
  RecognitionModelStatus,
  RecognitionResult,
  RecognitionRuntimeConfig,
  RecognitionRuntimeConfigState,
  RecognitionRuntimeConfigVersion,
  RecognitionScanImage,
  RecognitionScanResult,
  RecognitionVersionInfo,
  RecognitionVersionList,
  RecognitionWholeStatus,
} from "./type"

const unsupported = (message: string): Promise<never> => Promise.reject(new Error(message))

/** 未注入平台实现时的默认状态：各端在 bootstrap 中注入自己的适配器 */
const createEmptyModelStatus = (): RecognitionModelStatus => ({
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

/**
 * 未注入平台实现时的默认适配器
 * - Android 本次未接入，沿用此默认实现（页面展示不可用提示）
 */
const unsupportedRecognitionAdapter: RecognitionAdapter = {
  kind: "none",
  supported: false,
  localInferenceAvailable: false,
  cloudInferenceAvailable: false,
  resourceFolderSelectionAvailable: false,
  directoryScanAvailable: false,
  multiSelectAvailable: false,
  maxImageCount: 0,
  localMaxImageMb: 0,
  cloudMaxImageMb: 0,
  getModelStatus: async () => createEmptyModelStatus(),
  installModel: () => unsupported("当前端暂不支持角色识别"),
  listVersions: () => unsupported("当前端暂不支持角色识别"),
  applyVersion: () => unsupported("当前端暂不支持角色识别"),
  removeVersion: () => unsupported("当前端暂不支持角色识别"),
  cancelInstall: async () => {},
  removeModel: () => unsupported("当前端暂不支持角色识别"),
  subscribeModelEvents: async () => () => {},
  pickDirectory: async () => null,
  getDefaultResourcePath: async () => "",
  openResourceFolder: () => unsupported("当前平台暂不支持打开本地文件夹"),
  setResourceRoot: () => unsupported("当前端暂不支持角色识别"),
  pickImagePath: async () => null,
  pickImageDirectory: async () => null,
  scanImages: () => unsupported("当前端暂不支持角色识别"),
  getImagePreviewUrl: (path) => path,
  subscribeImageDrag: async () => () => {},
  recognizeImage: () => unsupported("当前端暂不支持角色识别"),
  recognizeCrop: () => unsupported("当前端暂不支持角色识别"),
}

let recognitionAdapter: RecognitionAdapter = unsupportedRecognitionAdapter

/**
 * 在端侧 bootstrap 中注入该端的识别适配器
 * @param adapter 平台实现
 */
export const configureRecognitionAdapter = (adapter: RecognitionAdapter) => {
  recognitionAdapter = adapter
}

/** 读取当前端的识别适配器 */
export const getRecognitionAdapter = (): RecognitionAdapter => recognitionAdapter

/**
 * 模型安装/切换是否进行中（不可重复触发安装/删除/切换）
 * @param status 模型状态（只读取 state）
 */
export const isRecognitionModelBusy = (status: Pick<RecognitionModelStatus, "state"> | null | undefined): boolean => {
  if (!status) return false
  return status.state === "downloading" || status.state === "verifying" || status.state === "importing"
}

/**
 * 切换角色识别资源根目录（供设置 Schema 的 applyValue 调用）
 * - 平台不支持或调用失败时只记录日志，不抛出未处理异常
 * @param root 资源根目录，空字符串表示回退程序默认路径
 */
export const setRecognitionResourceRoot = (root: string): Promise<void> => {
  const adapter = getRecognitionAdapter()
  if (!adapter.supported) return Promise.resolve()
  // 仅支持本地推理的端才需要切换本地资源目录，Web 云端适配器不调用
  if (!resolveRecognitionCapabilities(adapter).canManageLocalModel) return Promise.resolve()
  return adapter.setResourceRoot(String(root ?? "").trim()).catch((error: unknown) => {
    console.error("切换角色识别资源目录失败:", error)
  })
}
