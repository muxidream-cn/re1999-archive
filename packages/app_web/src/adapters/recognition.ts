import type { RecognitionAdapter, RecognitionModelStatus } from "@app/core/adapters/recognition"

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

const cloudUnavailable = (): Promise<never> => Promise.reject(new Error("云端识别接口尚未接入，Web 端当前仅保留识别适配器抽象"))

/**
 * Web 端云端识别适配器占位
 * - 后续接入方式：客户端上传裁切好的头像（`recognizeCrop`）到服务端识别接口
 * - 本次不实现服务端接口与 Web 识别页面，页面会按 `supported: false` 给出提示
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
  recognizeCrop: cloudUnavailable,
})
