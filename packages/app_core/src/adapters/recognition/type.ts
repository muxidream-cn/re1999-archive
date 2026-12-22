/** 识别候选角色 */
export interface RecognitionCandidate {
  /** 角色 id（与 /role/info 的角色 id 一致） */
  roleId: number
  /** 相似度百分比（1 - 差异度） */
  similarityPercent: number
  /** 置信度百分比（未过阈值时为 0） */
  confidencePercent: number
  /** 差异度（越小越像，过阈值线约为 0.1785） */
  scoreRaw: number
  /** 该角色组内并列达到最大相似度的样本数 */
  tieCount: number
}

/** 头部检测框（归一化 x/y/w/h，占原图比例） */
export type RecognitionBBox = [number, number, number, number]

/** 单个头部及其候选列表 */
export interface RecognitionHead {
  headIndex: number
  bbox: RecognitionBBox
  /** 头部框面积占整图比例 */
  areaRatio: number
  candidates: RecognitionCandidate[]
}

/** 整图兜底状态：单头裁剪图 / 多头取最大头 / 无头整图 */
export type RecognitionWholeStatus = "head_crop" | "multi_person" | "whole_image"

/** 单张图片的识别结果 */
export interface RecognitionResult {
  width: number
  height: number
  nHeads: number
  /** 差异度阈值 */
  threshold: number
  /** 评分口径（当前固定 difference_lower_better） */
  scoreType: string
  wholeStatus: RecognitionWholeStatus
  /** 整图兜底候选 */
  wholeCandidates: RecognitionCandidate[]
  heads: RecognitionHead[]
}

/** 模型资源安装状态 */
export type RecognitionModelState = "notInstalled" | "downloading" | "verifying" | "importing" | "ready" | "failed"

/** 已安装文件校验状态 */
export interface RecognitionModelFileStatus {
  path: string
  bytes: number
  present: boolean
}

/** 本地已安装版本（`current/` 或 `{version}/` 目录） */
export interface RecognitionInstalledVersion {
  version: string
  sizeBytes: number
  active: boolean
  /** 识别模型是否仍被其他本地版本引用（删除时只删向量还是全删含模型） */
  modelShared: boolean
  /** 头部检测模型字节数 */
  headModelBytes: number
  /** CCIP 特征模型字节数 */
  ccipModelBytes: number
  /** 识别模型文件字节数合计 */
  modelBytes: number
  /** 向量与清单等非模型文件字节数合计 */
  vectorBytes: number
}

/** 模型资源状态（本地端） */
export interface RecognitionModelStatus {
  state: RecognitionModelState
  installed: boolean
  /** 当前生效版本（`current/manifest.json` 的 version） */
  version: string | null
  /** 进行中的安装/切换目标版本 */
  targetVersion: string | null
  /** 当前使用的资源根目录 */
  resourceRoot: string
  modelDir: string | null
  currentFile: string | null
  downloadedBytes: number
  totalBytes: number
  filesCompleted: number
  filesTotal: number
  error: string | null
  manifestUrl: string
  installedFiles: RecognitionModelFileStatus[]
  /** 本地已安装版本（含 current 对应版本与其他版本目录） */
  installedVersions: RecognitionInstalledVersion[]
}

/** 版本列表中的单个版本（合并 GitHub Release 与本地安装状态） */
export interface RecognitionVersionInfo {
  version: string
  tag: string
  name: string
  publishedAt: string | null
  htmlUrl: string | null
  prerelease: boolean
  latest: boolean
  installed: boolean
  active: boolean
  /** 识别模型是否仍被其他本地版本引用（已安装版本有效） */
  modelShared: boolean
  /** 该版本头部检测模型字节数（已安装版本有效） */
  headModelBytes: number
  /** 该版本 CCIP 特征模型字节数（已安装版本有效） */
  ccipModelBytes: number
  /** 该版本识别模型文件字节数合计（已安装版本有效） */
  modelBytes: number
  /** 该版本向量与清单等非模型文件字节数合计（已安装版本有效） */
  vectorBytes: number
  /** Release 资产合计字节数（仅统计 GitHub 资产，不含 HF 上的 ONNX） */
  sizeBytes: number | null
}

/** 版本管理弹窗所需的版本列表 */
export interface RecognitionVersionList {
  versions: RecognitionVersionInfo[]
  latestVersion: string | null
  activeVersion: string | null
  /** 缓存/列表获取时间（Unix 秒） */
  fetchedAt: number | null
  fromCache: boolean
  warning: string | null
}

/** 安装进度事件 */
export interface RecognitionModelEvent {
  state: RecognitionModelState
  version: string | null
  currentFile: string | null
  downloadedBytes: number
  totalBytes: number
  filesCompleted: number
  filesTotal: number
  error: string | null
}

/** 模型事件订阅回调 */
export interface RecognitionModelEventHandlers {
  onEvent: (event: RecognitionModelEvent) => void
}

/** 目录扫描到的单张图片 */
export interface RecognitionScanImage {
  /** 图片绝对路径 */
  path: string
  /** 相对于所选目录的路径（统一用 `/` 分隔） */
  relPath: string
}

/** 目录扫描结果 */
export interface RecognitionScanResult {
  /** 所选目录 */
  dir: string
  /** 扫描到的图片列表（按相对路径排序） */
  images: RecognitionScanImage[]
  /** 图片数量超过上限被截断 */
  truncated: boolean
}

/** 拖入图片回调 */
export interface RecognitionImageDragHandlers {
  /** 拖入悬停状态变化 */
  onDragActive: (active: boolean) => void
  /** 释放文件（本地绝对路径） */
  onDrop: (paths: string[]) => void
}

/** 云端识别契约：客户端裁切后的头像（后续 Web 端使用） */
export interface RecognitionCropRequest {
  fileName: string
  bytes: Uint8Array
}

/** 云端整图识别契约：客户端上传整图，由服务端检测头部并外扩裁剪 */
export interface RecognitionImageRequest {
  fileName: string
  bytes: Uint8Array
}

/** 识别实现类型：本地推理 / 云端识别 / 默认不支持 */
export type RecognitionAdapterKind = "local" | "cloud" | "none"

/**
 * 角色识别适配器：隔离各端的识别实现差异
 * - 本地端（桌面/Android）：整图识别（`recognizeImage`），模型资源由端侧管理
 * - 云端（Web）：上传裁切头像（`recognizeCrop`），本地模型管理方法不适用
 */
export interface RecognitionAdapter {
  kind: RecognitionAdapterKind
  /** 当前端是否可用 */
  supported: boolean
  /** 读取本地模型资源状态 */
  getModelStatus: () => Promise<RecognitionModelStatus>
  /** 首次使用：下载并安装模型资源（最新清单） */
  installModel: () => Promise<RecognitionModelStatus>
  /** 列出可用模型版本（带缓存；refresh=true 强制刷新） */
  listVersions: (options?: { refresh?: boolean }) => Promise<RecognitionVersionList>
  /** 切换或更新到指定模型版本 */
  applyVersion: (version: string) => Promise<RecognitionModelStatus>
  /** 删除本地非当前版本 */
  removeVersion: (version: string) => Promise<RecognitionModelStatus>
  /** 取消进行中的模型安装 */
  cancelInstall: () => Promise<void>
  /** 删除已安装的模型资源 */
  removeModel: () => Promise<RecognitionModelStatus>
  /** 订阅模型安装进度事件 */
  subscribeModelEvents: (handlers: RecognitionModelEventHandlers) => Promise<() => void>
  /** 选择本地资源文件夹 */
  pickDirectory: () => Promise<string | null>
  /** 读取程序默认资源存储路径 */
  getDefaultResourcePath: () => Promise<string>
  /** 在系统文件管理器中打开资源文件夹 */
  openResourceFolder: (root: string) => Promise<void>
  /** 切换资源根目录（空值回退默认路径） */
  setResourceRoot: (root: string) => Promise<void>
  /** 选择本地图片 */
  pickImagePath: () => Promise<string | null>
  /** 选择批量识别的图片文件夹 */
  pickImageDirectory: () => Promise<string | null>
  /** 扫描文件夹内受支持的图片（默认递归子文件夹） */
  scanImages: (directory: string, options?: { recursive?: boolean }) => Promise<RecognitionScanResult>
  /** 把本地图片路径转换为 WebView 可加载的预览地址 */
  getImagePreviewUrl: (path: string) => string
  /** 订阅图片拖入事件 */
  subscribeImageDrag: (handlers: RecognitionImageDragHandlers) => Promise<() => void>
  /** 本地整图识别 */
  recognizeImage: (path: string, topK?: number) => Promise<RecognitionResult>
  /** 云端裁切头像识别（Web 端：只上传裁切头像） */
  recognizeCrop: (request: RecognitionCropRequest) => Promise<RecognitionCandidate[]>
  /** 读取本地图片原始字节（本地端可选：切换云端识别时上传整图） */
  readImageFile?: (path: string) => Promise<RecognitionImageRequest>
  /** 云端整图识别（可选：上传整图，由服务端检测头部并返回完整识别结果） */
  recognizeImageFile?: (request: RecognitionImageRequest, topK?: number) => Promise<RecognitionResult>
}
