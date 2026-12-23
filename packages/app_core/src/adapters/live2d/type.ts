/** GitHub 仓库解析结果 */
export interface GithubRepositoryInfo {
  owner: string
  repo: string
  repoName: string
  defaultBranch: string
  htmlUrl: string
}

/** GitHub 仓库目录项 */
export interface GithubDirectoryEntry {
  name: string
  path: string
}

/** GitHub 仓库目录列表 */
export interface GithubDirectoryListing {
  path: string
  entries: GithubDirectoryEntry[]
}

/** 用于 GitHub 请求与下载任务来源标识的信息 */
export interface Live2DSourceRef {
  owner: string
  repo: string
  repoName: string
  branch: string
  rolesPath: string
}

/** 本地保存的下载源 */
export interface Live2DSource extends Live2DSourceRef {
  id: string
  addedAt: number
}

/** 资源缓存占用统计（按资源根标识分组） */
export interface Live2DCacheUsage {
  root: string
  files: number
  bytes: number
}

/** 远程角色目录类型 */
export type RemoteLive2DModelKind = "live2d" | "spine" | "unknown"

/** 预检查后的远程角色目录信息 */
export interface RemoteLive2DModelInfo {
  name: string
  kind: RemoteLive2DModelKind
  supported: boolean
}

/** 远程模型下载进度 */
export interface Live2DRemoteDownloadProgress {
  completedFiles: number
  totalFiles: number
  downloadedBytes: number
  currentFile: string | null
}

/** Live2D 后台下载任务状态 */
export type Live2DDownloadStatus = "running" | "interrupted" | "failed" | "committing" | "completed"

/** 单个下载文件状态 */
export type Live2DDownloadFileState = "pending" | "downloading" | "completed" | "failed" | "committed"

/** 下载任务中的文件快照 */
export interface Live2DDownloadFile {
  relativePath: string
  state: Live2DDownloadFileState
  downloadedBytes: number
  totalBytes: number
  attempts: number
  error: string | null
}

/** 下载任务快照 */
export interface Live2DDownloadJob {
  id: string
  root: string
  source: Live2DSourceRef
  modelName: string
  modelPath: string
  targetPath: string
  status: Live2DDownloadStatus
  completedFiles: number
  totalFiles: number
  bytesDownloaded: number
  totalBytes: number
  currentFile: string | null
  files: Live2DDownloadFile[]
  error: string | null
  createdAt: number
  updatedAt: number
}

/** 轻量下载进度事件 */
export interface Live2DDownloadProgress {
  jobId: string
  status: Live2DDownloadStatus
  completedFiles: number
  totalFiles: number
  bytesDownloaded: number
  totalBytes: number
  currentFile: string | null
  failedFiles: number
  error: string | null
}

/** 任务清理事件 */
export interface Live2DDownloadRemovedEvent {
  jobId: string
}

/** 启动下载任务请求 */
export interface StartLive2DDownloadRequest {
  root: string
  source: Live2DSourceRef
  modelName: string
  overwrite: boolean
}

/** 全局下载事件订阅回调 */
export interface Live2DDownloadEventHandlers {
  onProgress: (progress: Live2DDownloadProgress) => void
  onJob: (job: Live2DDownloadJob) => void
  onRemoved: (event: Live2DDownloadRemovedEvent) => void
}

/** 桌宠窗口持久化配置（存放于模型目录 pet.json） */
export interface Live2DPetConfig {
  x: number
  y: number
  width: number
  height: number
  /** 窗口缩放比例（1 为默认尺寸） */
  scale: number
  /** 锁定后不可拖动与点击模型 */
  locked: boolean
}

/** 桌宠会话状态（主窗口与桌宠窗口共享） */
export interface Live2DPetSession {
  root: string
  modelPath: string
  alwaysOnTop: boolean
  /** 窗口缩放比例（1 为默认尺寸） */
  scale: number
  /** 锁定后不可拖动与点击模型 */
  locked: boolean
  /** 是否开启鼠标穿透 */
  clickThrough: boolean
  /** 是否开启鼠标追踪（视线与头部跟随鼠标移动） */
  mouseFollow: boolean
}

/** Live2D 资源存储方式：真实文件系统目录 或 浏览器 IndexedDB 本地库 */
export type Live2DStorageMode = "filesystem" | "indexeddb"

/** Live2D 资源适配器：隔离各端目录选择、模型读取与后台下载差异 */
export interface Live2DResourceAdapter {
  /** 当前端是否支持选择并读取本地 Live2D 资源目录 */
  supported: boolean
  /** 当前端的资源存储方式 */
  storageMode: Live2DStorageMode
  /** 当前端是否支持用户选择或修改资源文件夹（Android 固定使用应用私有目录） */
  canPickDirectory: boolean
  /** 当前端是否支持从远程仓库下载模型资源 */
  canDownloadRemote: boolean
  /** 当前端是否支持将 Live2D 模型设为桌面宠物窗口 */
  canUseDesktopPet: boolean
  /**
   * 选择 Live2D 资源根目录
   * @returns 所选目录绝对路径；用户取消时返回 null
   */
  pickDirectory: () => Promise<string | null>
  /**
   * 获取程序默认的 Live2D 资源目录
   * @returns 默认目录绝对路径；不支持的平台返回空字符串
   */
  getDefaultResourcePath: () => Promise<string>
  /**
   * 扫描资源根目录，返回符合旧/新目录布局的模型相对目录标识
   * @param root 资源根目录
   */
  listModels: (root: string) => Promise<string[]>
  /**
   * 删除资源根目录下已下载的 Live2D 模型目录
   * @param root 资源根目录
   * @param modelPath 模型相对目录标识
   */
  deleteModel: (root: string, modelPath: string) => Promise<void>
  /**
   * 在系统文件管理器中打开 Live2D 资源根目录
   * @param root 资源根目录
   */
  openResourceFolder: (root: string) => Promise<void>
  /**
   * 读取资源根目录下的相对路径文件
   * @param root 资源根目录
   * @param relativePath 相对于资源根目录的文件路径
   */
  readFile: (root: string, relativePath: string) => Promise<Uint8Array>
  /**
   * 解析 GitHub 仓库地址并读取规范仓库名与默认分支
   * @param input 仓库地址或 owner/repo
   */
  resolveGithubRepository: (input: string) => Promise<GithubRepositoryInfo>
  /**
   * 列出 GitHub 仓库的分支名称列表
   * @param owner 仓库所有者
   * @param repo 仓库名
   */
  listGithubBranches: (owner: string, repo: string) => Promise<string[]>
  /**
   * 列出 GitHub 仓库指定目录下的子目录
   * @param owner 仓库所有者
   * @param repo 仓库名
   * @param reference 分支或提交
   * @param path 仓库内相对目录，空字符串表示根目录
   */
  listGithubDirectories: (owner: string, repo: string, reference: string, path: string) => Promise<GithubDirectoryListing>
  /**
   * 按下载源读取角色父级文件夹下的角色目录名
   * @param source 下载源
   */
  listRemoteModels: (source: Live2DSourceRef) => Promise<string[]>
  /**
   * 预读取远程角色目录文件结构并判断是否为受支持的 Live2D 模型
   * @param source 下载源
   */
  inspectRemoteModels: (source: Live2DSourceRef) => Promise<RemoteLive2DModelInfo[]>
  /**
   * 将远程角色目录的全部文件下载到本端缓存（Web 端写入 IndexedDB；桌面端由后台下载任务处理，无需实现）
   * @param source 下载源
   * @param modelName 角色目录名
   * @param onProgress 下载进度回调（可选）
   */
  downloadRemoteModel?: (source: Live2DSourceRef, modelName: string, onProgress?: (progress: Live2DRemoteDownloadProgress) => void) => Promise<void>
  /**
   * 启动独立后台下载任务
   * @param request 下载请求
   */
  startDownloadJob: (request: StartLive2DDownloadRequest) => Promise<Live2DDownloadJob>
  /**
   * 读取资源根目录关联的持久任务（含重启前未完成任务）
   * @param root 资源根目录
   */
  listDownloadJobs: (root: string) => Promise<Live2DDownloadJob[]>
  /**
   * 读取指定任务完整快照
   * @param root 资源根目录
   * @param jobId 任务 ID
   */
  getDownloadJob: (root: string, jobId: string) => Promise<Live2DDownloadJob>
  /**
   * 继续或重试指定任务
   * @param root 资源根目录
   * @param jobId 任务 ID
   */
  resumeDownloadJob: (root: string, jobId: string) => Promise<Live2DDownloadJob>
  /**
   * 停止任务并清理该任务的未提交暂存内容
   * @param root 资源根目录
   * @param jobId 任务 ID
   */
  cancelDownloadJob: (root: string, jobId: string) => Promise<void>
  /**
   * 订阅全局下载任务事件
   * @param handlers 事件回调
   * @returns 取消订阅函数
   */
  subscribeDownloadEvents: (handlers: Live2DDownloadEventHandlers) => Promise<() => void>
  /**
   * 清除某个模型源在本端缓存的全部文件（Web 端为浏览器本地存储；桌面端无需实现）
   * @param source 模型源标识
   */
  clearSourceCache?: (source: Live2DSourceRef) => Promise<void>
  /**
   * 清除指定资源根下的全部本地缓存（Web 端为浏览器本地存储；桌面端无需实现）
   * @param root 资源根标识
   */
  clearResourceRootCache?: (root: string) => Promise<void>
  /**
   * 重新读取上次导入的本地目录并刷新本地库（Web 端在浏览器保存了目录句柄时支持）
   * @returns 导入后的资源根标识；无法重新读取时返回 null
   */
  reimportLocalDirectory?: () => Promise<string | null>
  /**
   * 统计本端资源缓存占用（Web 端为浏览器本地存储；桌面端无需实现）
   */
  getResourceCacheUsage?: () => Promise<Live2DCacheUsage[]>
  /**
   * 打开桌宠窗口；已打开时切换模型并聚焦
   * @param root 资源根目录
   * @param modelPath 模型相对目录
   */
  openDesktopPet: (root: string, modelPath: string) => Promise<Live2DPetSession>
  /**
   * 读取当前桌宠会话
   * @returns 未打开桌宠时返回 null
   */
  getDesktopPetSession: () => Promise<Live2DPetSession | null>
  /** 关闭桌宠窗口 */
  closeDesktopPet: () => Promise<void>
  /**
   * 设置桌宠窗口是否始终置顶
   * @param alwaysOnTop 是否置顶
   */
  setDesktopPetAlwaysOnTop: (alwaysOnTop: boolean) => Promise<void>
  /**
   * 设置桌宠窗口缩放比例
   * @param scale 缩放比例（1 为默认尺寸）
   */
  setDesktopPetScale: (scale: number) => Promise<void>
  /**
   * 设置桌宠锁定状态（锁定后不可拖动与点击）
   * @param locked 是否锁定
   */
  setDesktopPetLocked: (locked: boolean) => Promise<void>
  /**
   * 设置桌宠鼠标穿透
   * @param clickThrough 是否开启穿透
   */
  setDesktopPetClickThrough: (clickThrough: boolean) => Promise<void>
  /**
   * 按模型透明区域动态切换桌宠窗口穿透
   * @param passthrough 是否让鼠标事件穿透到下层窗口（不修改手动穿透开关）
   */
  setDesktopPetPassthrough: (passthrough: boolean) => Promise<void>
  /**
   * 获取鼠标相对当前窗口内容区的归一化坐标
   * @returns 坐标范围 0..1；鼠标在窗口外或平台不支持时返回 null
   */
  getCursorWindowRelativePosition: () => Promise<{ x: number; y: number } | null>
  /**
   * 设置桌宠鼠标追踪开关
   * @param mouseFollow 是否开启鼠标追踪
   */
  setDesktopPetMouseFollow: (mouseFollow: boolean) => Promise<void>
  /**
   * 读取全局鼠标位置（用于鼠标远离桌宠窗口后的持续追踪）
   * @returns 鼠标在屏幕中的逻辑像素坐标；当前平台不支持时返回 null
   */
  getScreenCursorPosition: () => Promise<{ x: number; y: number } | null>
  /**
   * 订阅桌宠会话变更事件
   * @param handler 会话变更回调；桌宠关闭时收到 null
   * @returns 取消订阅函数
   */
  subscribeDesktopPetSession: (handler: (session: Live2DPetSession | null) => void) => Promise<() => void>
  /** 开始拖动桌宠窗口 */
  startDesktopPetDrag: () => Promise<void>
}
