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

/** 本地推理运行时配置（不影响已下载模型与向量数据） */
export interface RecognitionRuntimeConfig {
  /** ONNX intra-op 线程数（1–16，默认 4） */
  intraThreads: number
  /** 每张图返回候选数（1–20，默认 5） */
  topK: number
  /** 自定义差异度阈值；null 表示使用模型清单阈值或内置默认值 */
  threshold: number | null
}

/** 单个已安装版本的运行时配置 */
export interface RecognitionRuntimeConfigVersion {
  version: string
  active: boolean
  config: RecognitionRuntimeConfig
  /** 该版本模型清单阈值；null 表示使用内置默认值 */
  modelThreshold: number | null
}

/** 运行时配置弹窗状态 */
export interface RecognitionRuntimeConfigState {
  /** 是否所有版本共用同一份配置 */
  shared: boolean
  sharedConfig: RecognitionRuntimeConfig
  versions: RecognitionRuntimeConfigVersion[]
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

/** 云端识别契约：客户端裁切后的头像（保留契约，当前页面使用整图上传） */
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
 * - 本地端（Windows）：整图识别（`recognizeImage`），模型资源由端侧管理
 * - 云端（Web）：整图上传（`recognizeImageFile`），本地模型管理方法不适用
 * - Android 骨架：仅云端可用，本地识别命令框架已就绪但推理尚未启用
 */
export interface RecognitionAdapter {
  kind: RecognitionAdapterKind
  /** 当前端是否可用 */
  supported: boolean
  /** 是否支持本地推理；false 表示仅云端可用（默认 true，兼容既有本地端实现） */
  localInferenceAvailable?: boolean
  /** 是否支持云端推理（缺省时依据是否提供覆盖读字节/上传识别方法推断） */
  cloudInferenceAvailable?: boolean
  /** 是否支持选择/打开自定义资源文件夹；false 表示仅使用应用私有默认目录（Android 受分区存储限制） */
  resourceFolderSelectionAvailable?: boolean
  /** 是否支持选择文件夹并扫描目录批量识别（仅桌面端本地推理） */
  directoryScanAvailable?: boolean
  /** 是否支持一次选择多张图片（缺省时依据 pickImagePaths / pickImageDirectory 推断） */
  multiSelectAvailable?: boolean
  /** 单次最多导入图片数量（默认 3000） */
  maxImageCount?: number
  /** 本地推理单张图片大小上限（MB，默认 100） */
  localMaxImageMb?: number
  /** 云端推理单张图片大小上限（MB，默认 10） */
  cloudMaxImageMb?: number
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
  /** 读取本地推理运行时配置（共享开关、共享配置与各版本配置） */
  getRuntimeConfigs?: () => Promise<RecognitionRuntimeConfigState>
  /** 切换“所有版本共用同一份配置”开关 */
  setRuntimeConfigShared?: (shared: boolean) => Promise<RecognitionRuntimeConfigState>
  /** 保存运行时配置：共用模式传 version = null，非共用模式传具体版本号 */
  saveRuntimeConfig?: (version: string | null, config: RecognitionRuntimeConfig) => Promise<RecognitionRuntimeConfigState>
  /** 选择本地图片 */
  pickImagePath: () => Promise<string | null>
  /** 多选本地图片（未实现时页面回退 pickImageDirectory 流程，如 Android 多选 URI） */
  pickImagePaths?: () => Promise<string[] | null>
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
  /** 云端裁切头像识别（保留契约，当前页面使用整图上传） */
  recognizeCrop: (request: RecognitionCropRequest) => Promise<RecognitionCandidate[]>
  /** 读取本地图片原始字节（云端模式依赖：供整图上传） */
  readImageFile?: (path: string) => Promise<RecognitionImageRequest>
  /** 云端整图识别（云端模式依赖：上传整图，由服务端检测头部并返回完整识别结果） */
  recognizeImageFile?: (request: RecognitionImageRequest, topK?: number) => Promise<RecognitionResult>
}
