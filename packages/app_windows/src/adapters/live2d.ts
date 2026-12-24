import { getGithubProxySetting } from "@app/core/utils/githubProxy"
import { getGithubTokenSetting } from "@app/core/utils/githubToken"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { appConfigDir, join } from "@tauri-apps/api/path"
import { getCurrentWindow, cursorPosition } from "@tauri-apps/api/window"
import { open } from "@tauri-apps/plugin-dialog"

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

export const createWindowsLive2DAdapter = (): Live2DResourceAdapter => ({
  supported: true,
  storageMode: "filesystem",
  canPickDirectory: true,
  canDownloadRemote: true,
  canUseDesktopPet: true,
  pickDirectory: async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "选择 Live2D 资源文件夹",
    })
    return typeof selected === "string" ? selected : null
  },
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
  openResourceFolder: (root) => invoke<void>("open_live2d_resource_folder", { root }),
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
  openDesktopPet: (root, modelPath) => invoke<Live2DPetSession>("open_live2d_pet", { root, modelPath }),
  getDesktopPetSession: () => invoke<Live2DPetSession | null>("get_live2d_pet_session"),
  closeDesktopPet: () => invoke<void>("close_live2d_pet"),
  setDesktopPetAlwaysOnTop: (alwaysOnTop) => invoke<void>("set_live2d_pet_always_on_top", { alwaysOnTop }),
  setDesktopPetScale: (scale) => invoke<void>("set_live2d_pet_scale", { scale }),
  setDesktopPetLocked: (locked) => invoke<void>("set_live2d_pet_locked", { locked }),
  setDesktopPetClickThrough: (clickThrough) => invoke<void>("set_live2d_pet_click_through", { clickThrough }),
  setDesktopPetMouseFollow: (mouseFollow) => invoke<void>("set_live2d_pet_mouse_follow", { mouseFollow }),
  setDesktopPetPassthrough: (passthrough) => invoke<void>("set_live2d_pet_passthrough", { passthrough }),
  getCursorWindowRelativePosition: async () => {
    const window = getCurrentWindow()
    const [cursor, position, size] = await Promise.all([cursorPosition(), window.innerPosition(), window.innerSize()])
    if (size.width <= 0 || size.height <= 0) return null
    const x = (cursor.x - position.x) / size.width
    const y = (cursor.y - position.y) / size.height
    if (x < 0 || x > 1 || y < 0 || y > 1) return null
    return { x, y }
  },
  getScreenCursorPosition: async () => {
    const position = await cursorPosition()
    const ratio = window.devicePixelRatio || 1
    return { x: position.x / ratio, y: position.y / ratio }
  },
  subscribeDesktopPetSession: (handler) => listen<Live2DPetSession | null>("live2d-pet-session", (event) => handler(event.payload)),
  startDesktopPetDrag: () => getCurrentWindow().startDragging(),
})
