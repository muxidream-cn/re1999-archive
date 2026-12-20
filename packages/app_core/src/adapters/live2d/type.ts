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

/** 远程角色目录类型 */
export type RemoteLive2DModelKind = "live2d" | "spine" | "unknown"

/** 预检查后的远程角色目录信息 */
export interface RemoteLive2DModelInfo {
  name: string
  kind: RemoteLive2DModelKind
  supported: boolean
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

/** Live2D 资源适配器：隔离各端目录选择、模型读取与后台下载差异 */
export interface Live2DResourceAdapter {
  /** 当前端是否支持选择并读取本地 Live2D 资源目录 */
  supported: boolean
  /** 当前端是否支持从远程仓库下载模型资源 */
  canDownloadRemote: boolean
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
}
