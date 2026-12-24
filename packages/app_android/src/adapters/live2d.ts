import { getGithubProxySetting } from "@app/core/utils/githubProxy"
import { getGithubTokenSetting } from "@app/core/utils/githubToken"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { appConfigDir, join } from "@tauri-apps/api/path"

import type {
  GithubDirectoryListing,
  GithubRepositoryInfo,
  Live2DDownloadJob,
  Live2DDownloadProgress,
  Live2DDownloadRemovedEvent,
  Live2DPetSession,
  Live2DResourceAdapter,
  RemoteLive2DModelInfo,
} from "@app/core/adapters/live2d"

const unsupportedPet = (): Promise<never> => Promise.reject(new Error("Android 端暂不支持桌宠功能"))

/**
 * Android 端 Live2D 资源适配器
 * - 资源固定存放在应用私有目录（`get_live2d_default_resource_path`），不支持选择或修改本地文件夹
 * - GitHub 远程检测与后台下载复用 app_tauri 命令
 * - 不支持桌宠与打开本地文件夹
 */
export const createAndroidLive2DAdapter = (): Live2DResourceAdapter => ({
  supported: true,
  storageMode: "filesystem",
  canPickDirectory: false,
  canDownloadRemote: true,
  canUseDesktopPet: false,
  /** Android 受分区存储与现有选择器限制，不支持选择任意文件夹 */
  pickDirectory: async () => null,
  getDefaultResourcePath: async () => {
    try {
      return await invoke<string>("get_live2d_default_resource_path")
    } catch (error) {
      console.warn("调用默认 Live2D 存储目录命令失败，回退到设置目录路径计算:", error)
      return join(await appConfigDir(), "live2d")
    }
  },
  listModels: (root) => invoke<string[]>("list_live2d_models", { root }),
  readFile: async (root, relativePath) => {
    const buffer = await invoke<ArrayBuffer>("read_live2d_file", { root, relativePath })
    return new Uint8Array(buffer)
  },
  resolveGithubRepository: (input) =>
    invoke<GithubRepositoryInfo>("resolve_github_repository", { input, token: getGithubTokenSetting(), proxy: getGithubProxySetting() }),
  listGithubBranches: (owner, repo) =>
    invoke<string[]>("list_github_branches", { owner, repo, token: getGithubTokenSetting(), proxy: getGithubProxySetting() }),
  listGithubDirectories: (owner, repo, reference, path) =>
    invoke<GithubDirectoryListing>("list_github_directories", {
      owner,
      repo,
      reference,
      path,
      token: getGithubTokenSetting(),
      proxy: getGithubProxySetting(),
    }),
  listRemoteModels: (source) =>
    invoke<string[]>("list_remote_live2d_models", { source, token: getGithubTokenSetting(), proxy: getGithubProxySetting() }),
  inspectRemoteModels: (source) =>
    invoke<RemoteLive2DModelInfo[]>("inspect_remote_live2d_models", { source, token: getGithubTokenSetting(), proxy: getGithubProxySetting() }),
  deleteModel: (root, modelPath) => invoke<void>("delete_live2d_model", { root, modelPath }),
  openResourceFolder: () => Promise.reject(new Error("Android 端暂不支持打开本地 Live2D 资源文件夹")),
  startDownloadJob: (request) =>
    invoke<Live2DDownloadJob>("start_live2d_download_job", { request, token: getGithubTokenSetting(), proxy: getGithubProxySetting() }),
  listDownloadJobs: (root) => invoke<Live2DDownloadJob[]>("list_live2d_download_jobs", { root }),
  getDownloadJob: (root, jobId) => invoke<Live2DDownloadJob>("get_live2d_download_job", { root, jobId }),
  resumeDownloadJob: (root, jobId) => invoke<Live2DDownloadJob>("resume_live2d_download_job", { root, jobId }),
  cancelDownloadJob: (root, jobId) => invoke<void>("cancel_live2d_download_job", { root, jobId }),
  subscribeDownloadEvents: async (handlers) => {
    const unlisteners = await Promise.all([
      listen<Live2DDownloadProgress>("live2d-download-progress", (event) => handlers.onProgress(event.payload)),
      listen<Live2DDownloadJob>("live2d-download-job", (event) => handlers.onJob(event.payload)),
      listen<Live2DDownloadRemovedEvent>("live2d-download-removed", (event) => handlers.onRemoved(event.payload)),
    ])
    return () => {
      for (const unlisten of unlisteners) unlisten()
    }
  },
  openDesktopPet: () => unsupportedPet(),
  getDesktopPetSession: async (): Promise<Live2DPetSession | null> => null,
  closeDesktopPet: async () => {},
  setDesktopPetAlwaysOnTop: () => unsupportedPet(),
  setDesktopPetScale: () => unsupportedPet(),
  setDesktopPetLocked: () => unsupportedPet(),
  setDesktopPetClickThrough: () => unsupportedPet(),
  setDesktopPetMouseFollow: () => unsupportedPet(),
  setDesktopPetPassthrough: () => unsupportedPet(),
  getCursorWindowRelativePosition: async () => null,
  getScreenCursorPosition: async () => null,
  subscribeDesktopPetSession: async () => () => {},
  startDesktopPetDrag: () => unsupportedPet(),
})
