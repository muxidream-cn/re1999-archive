import type { RecognitionAdapter } from "./type"

/**
 * 角色识别统一能力集合：页面与设置只读取这些标记，不再直接判断平台或适配器方法
 */
export interface RecognitionCapabilities {
  /** 当前端是否已接入角色识别 */
  supported: boolean
  /** 是否支持本地推理 */
  hasLocalInference: boolean
  /** 是否支持云端推理 */
  hasCloudInference: boolean
  /** 是否可在本地/云端之间切换 */
  canSwitchInferenceMode: boolean
  /** 是否支持管理本地模型版本与资源目录 */
  canManageLocalModel: boolean
  /** 是否支持自定义资源文件夹 */
  canChangeResourceFolder: boolean
  /** 是否支持选择文件夹并扫描目录批量识别 */
  canScanDirectory: boolean
  /** 是否支持一次选择多张图片 */
  canSelectMultiple: boolean
  /** 是否支持配置本地推理运行时参数（线程数 / Top-K / 阈值） */
  canConfigureRuntime: boolean
  /** 单次最多导入图片数量 */
  maxImageCount: number
  /** 本地推理单张图片大小上限（MB） */
  localMaxImageMb: number
  /** 云端推理单张图片大小上限（MB） */
  cloudMaxImageMb: number
}

/** 单次导入图片数量默认上限（与桌面端扫描上限一致） */
export const DEFAULT_MAX_IMAGE_COUNT = 3000

/** 本地推理单张图片大小默认上限（MB） */
export const DEFAULT_LOCAL_MAX_IMAGE_MB = 100

/** 云端推理单张图片大小默认上限（MB） */
export const DEFAULT_CLOUD_MAX_IMAGE_MB = 10

/**
 * 归一化适配器能力：显式声明优先，缺省时按保守默认值推断
 * @param adapter 端侧识别适配器
 */
export const resolveRecognitionCapabilities = (adapter: RecognitionAdapter): RecognitionCapabilities => {
  const supported = adapter.supported === true
  const hasLocalInference = supported && adapter.localInferenceAvailable !== false
  const hasCloudInference =
    supported &&
    (adapter.cloudInferenceAvailable === true ||
      (adapter.cloudInferenceAvailable === undefined &&
        typeof adapter.readImageFile === "function" &&
        typeof adapter.recognizeImageFile === "function"))
  const canScanDirectory = supported && hasLocalInference && adapter.directoryScanAvailable === true
  const canSelectMultiple =
    supported &&
    (adapter.multiSelectAvailable === true ||
      (adapter.multiSelectAvailable === undefined &&
        (typeof adapter.pickImagePaths === "function" || typeof adapter.pickImageDirectory === "function")))
  const canConfigureRuntime =
    hasLocalInference &&
    typeof adapter.getRuntimeConfigs === "function" &&
    typeof adapter.setRuntimeConfigShared === "function" &&
    typeof adapter.saveRuntimeConfig === "function"

  return {
    supported,
    hasLocalInference,
    hasCloudInference,
    canSwitchInferenceMode: hasLocalInference && hasCloudInference,
    canManageLocalModel: supported && hasLocalInference,
    canChangeResourceFolder: supported && adapter.resourceFolderSelectionAvailable !== false,
    canScanDirectory,
    canSelectMultiple,
    canConfigureRuntime,
    maxImageCount: supported && adapter.maxImageCount !== undefined ? Math.max(0, adapter.maxImageCount) : DEFAULT_MAX_IMAGE_COUNT,
    localMaxImageMb: adapter.localMaxImageMb ?? DEFAULT_LOCAL_MAX_IMAGE_MB,
    cloudMaxImageMb: adapter.cloudMaxImageMb ?? DEFAULT_CLOUD_MAX_IMAGE_MB,
  }
}
