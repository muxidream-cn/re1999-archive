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
  Live2DSource,
  Live2DSourceRef,
  Live2DResourceAdapter,
  RemoteLive2DModelInfo,
  RemoteLive2DModelKind,
  StartLive2DDownloadRequest,
} from "./type"

const unsupported = (message: string): Promise<never> => Promise.reject(new Error(message))

/** 未注入平台实现时的默认适配器：明确提示当前平台暂不支持，避免调用方崩溃 */
const unsupportedLive2DAdapter: Live2DResourceAdapter = {
  supported: false,
  canDownloadRemote: false,
  pickDirectory: () => unsupported("当前平台暂不支持选择本地 Live2D 资源目录"),
  getDefaultResourcePath: async () => "",
  listModels: () => unsupported("当前平台暂不支持读取本地 Live2D 资源"),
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
