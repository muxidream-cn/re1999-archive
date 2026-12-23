import type { Live2DResourceAdapter } from "./type"

export type {
  GithubDirectoryEntry,
  GithubDirectoryListing,
  GithubRepositoryInfo,
  Live2DDownloadEventHandlers,
  Live2DDownloadFile,
  Live2DDownloadFileState,
  Live2DDownloadJob,
  Live2DDownloadProgress,
  Live2DDownloadRemovedEvent,
  Live2DDownloadStatus,
  Live2DCacheUsage,
  Live2DPetConfig,
  Live2DPetSession,
  Live2DRemoteDownloadProgress,
  Live2DSource,
  Live2DSourceRef,
  Live2DResourceAdapter,
  Live2DStorageMode,
  RemoteLive2DModelInfo,
  RemoteLive2DModelKind,
  StartLive2DDownloadRequest,
} from "./type"

/** 桌宠缩放范围（1 为默认窗口尺寸，允许在 50%–1000% 之间微调） */
export const LIVE2D_PET_MIN_SCALE = 0.5
export const LIVE2D_PET_MAX_SCALE = 10
/** 桌宠缩放百分比上下限（对应 50%–1000%） */
export const LIVE2D_PET_MIN_PERCENT = Math.round(LIVE2D_PET_MIN_SCALE * 100)
export const LIVE2D_PET_MAX_PERCENT = Math.round(LIVE2D_PET_MAX_SCALE * 100)

/**
 * 规范化用户输入的桌宠缩放百分比
 * @param raw 用户输入的百分比文本或数值
 * @param fallback 输入非法时回退的百分比（通常是当前比例）
 * @returns 取整并限制在 50–1000 之间的百分比
 */
export const normalizeLive2DPetScalePercent = (raw: string | number, fallback: number) => {
  const value = typeof raw === "number" ? raw : Number.parseFloat(raw)
  if (!Number.isFinite(value)) return fallback
  return Math.min(LIVE2D_PET_MAX_PERCENT, Math.max(LIVE2D_PET_MIN_PERCENT, Math.round(value)))
}

const unsupported = (message: string): Promise<never> => Promise.reject(new Error(message))

/** 未注入平台实现时的默认适配器：明确提示当前平台暂不支持，避免调用方崩溃 */
const unsupportedLive2DAdapter: Live2DResourceAdapter = {
  supported: false,
  storageMode: "filesystem",
  canPickDirectory: false,
  canDownloadRemote: false,
  canUseDesktopPet: false,
  pickDirectory: () => unsupported("当前平台暂不支持选择本地 Live2D 资源目录"),
  getDefaultResourcePath: async () => "",
  listModels: () => unsupported("当前平台暂不支持读取本地 Live2D 资源"),
  deleteModel: () => unsupported("当前平台暂不支持删除本地 Live2D 模型"),
  openResourceFolder: () => unsupported("当前平台暂不支持打开本地 Live2D 资源文件夹"),
  readFile: () => unsupported("当前平台暂不支持读取本地 Live2D 资源"),
  resolveGithubRepository: () => unsupported("当前平台暂不支持解析 GitHub 下载源"),
  listGithubBranches: () => unsupported("当前平台暂不支持读取 GitHub 仓库分支"),
  listGithubDirectories: () => unsupported("当前平台暂不支持浏览 GitHub 仓库目录"),
  listRemoteModels: () => unsupported("当前平台暂不支持获取远程角色列表"),
  inspectRemoteModels: () => unsupported("当前平台暂不支持检测远程角色目录"),
  startDownloadJob: () => unsupported("当前平台暂不支持后台下载 Live2D 模型"),
  listDownloadJobs: () => unsupported("当前平台暂不支持读取后台下载任务"),
  getDownloadJob: () => unsupported("当前平台暂不支持读取下载任务详情"),
  resumeDownloadJob: () => unsupported("当前平台暂不支持继续下载任务"),
  cancelDownloadJob: () => unsupported("当前平台暂不支持取消下载任务"),
  subscribeDownloadEvents: async () => () => {},
  openDesktopPet: () => unsupported("当前平台暂不支持将 Live2D 模型设为桌宠"),
  getDesktopPetSession: async () => null,
  closeDesktopPet: async () => {},
  setDesktopPetAlwaysOnTop: () => unsupported("当前平台暂不支持设置桌宠窗口置顶"),
  setDesktopPetScale: () => unsupported("当前平台暂不支持调整桌宠缩放"),
  setDesktopPetLocked: () => unsupported("当前平台暂不支持锁定桌宠"),
  setDesktopPetClickThrough: () => unsupported("当前平台暂不支持设置桌宠鼠标穿透"),
  setDesktopPetPassthrough: () => unsupported("当前平台暂不支持设置桌宠透明区域穿透"),
  getCursorWindowRelativePosition: async () => null,
  setDesktopPetMouseFollow: () => unsupported("当前平台暂不支持设置桌宠鼠标追踪"),
  getScreenCursorPosition: async () => null,
  subscribeDesktopPetSession: async () => () => {},
  startDesktopPetDrag: () => unsupported("当前平台暂不支持拖动桌宠窗口"),
}

let live2dAdapter: Live2DResourceAdapter = unsupportedLive2DAdapter

/**
 * 在端侧 bootstrap 中注入该端的 Live2D 资源适配器
 * @param adapter 平台实现
 */
export const configureLive2DAdapter = (adapter: Live2DResourceAdapter) => {
  live2dAdapter = adapter
}

/** 读取当前端的 Live2D 资源适配器 */
export const getLive2DAdapter = (): Live2DResourceAdapter => live2dAdapter
