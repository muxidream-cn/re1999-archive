import {
  recognizeCloudImage,
  type RecognitionAdapter,
  type RecognitionImageRequest,
  type RecognitionModelEvent,
  type RecognitionModelStatus,
  type RecognitionResult,
  type RecognitionRuntimeConfig,
  type RecognitionRuntimeConfigState,
  type RecognitionScanResult,
  type RecognitionVersionList,
} from "@app/core/adapters/recognition"
import { getGithubProxySetting } from "@app/core/utils/githubProxy"
import { getGithubTokenSetting } from "@app/core/utils/githubToken"
import { convertFileSrc, invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { appLocalDataDir, join } from "@tauri-apps/api/path"
import { getCurrentWebview } from "@tauri-apps/api/webview"
import { open } from "@tauri-apps/plugin-dialog"

const IMAGE_FILTERS = [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] }]

/**
 * 从路径取文件名
 * @param path 本地文件路径
 */
const fileNameOf = (path: string) => {
  const normalized = path.replace(/\\/g, "/")
  const index = normalized.lastIndexOf("/")
  return index < 0 ? normalized : normalized.slice(index + 1)
}

/**
 * Windows 端本地角色识别适配器
 * - 模型资源按版本存放在资源根目录（`current/` + 版本号目录），推理完全在本地 ONNX Runtime 中完成
 * - 图片只传本地路径，不通过 IPC 传输图片字节
 */
export const createWindowsRecognitionAdapter = (): RecognitionAdapter => ({
  kind: "local",
  supported: true,
  localInferenceAvailable: true,
  cloudInferenceAvailable: true,
  resourceFolderSelectionAvailable: true,
  directoryScanAvailable: true,
  multiSelectAvailable: true,
  maxImageCount: 3000,
  localMaxImageMb: 100,
  cloudMaxImageMb: 10,
  getModelStatus: () => invoke<RecognitionModelStatus>("get_recognition_model_status"),
  installModel: () => invoke<RecognitionModelStatus>("install_recognition_models", { proxy: getGithubProxySetting() }),
  listVersions: (options) =>
    invoke<RecognitionVersionList>("list_recognition_versions", {
      refresh: options?.refresh ?? false,
      token: getGithubTokenSetting(),
      proxy: getGithubProxySetting(),
    }),
  applyVersion: (version) => invoke<RecognitionModelStatus>("apply_recognition_version", { version, proxy: getGithubProxySetting() }),
  removeVersion: (version) => invoke<RecognitionModelStatus>("remove_recognition_version", { version }),
  cancelInstall: () => invoke<void>("cancel_recognition_model_install"),
  removeModel: () => invoke<RecognitionModelStatus>("remove_recognition_models"),
  subscribeModelEvents: async (handlers) => {
    const unlisten = await listen<RecognitionModelEvent>("recognition-model-install", (event) => handlers.onEvent(event.payload))
    return () => unlisten()
  },
  pickDirectory: async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "选择角色识别资源文件夹",
    })
    return typeof selected === "string" ? selected : null
  },
  getDefaultResourcePath: async () => {
    try {
      return await invoke<string>("get_recognition_default_resource_path")
    } catch (error) {
      console.warn("调用默认角色识别资源目录命令失败，回退到应用本地数据目录计算:", error)
      return join(await appLocalDataDir(), "recognition")
    }
  },
  openResourceFolder: (root) => invoke<void>("open_recognition_resource_folder", { root }),
  setResourceRoot: (root) => invoke<void>("set_recognition_resource_root", { root }),
  getRuntimeConfigs: () => invoke<RecognitionRuntimeConfigState>("get_recognition_runtime_configs"),
  setRuntimeConfigShared: (shared) => invoke<RecognitionRuntimeConfigState>("set_recognition_runtime_config_shared", { shared }),
  saveRuntimeConfig: (version, config: RecognitionRuntimeConfig) =>
    invoke<RecognitionRuntimeConfigState>("save_recognition_runtime_config", { version, config }),
  pickImagePath: async () => {
    const selected = await open({
      multiple: false,
      title: "选择要识别的图片",
      filters: IMAGE_FILTERS,
    })
    return typeof selected === "string" ? selected : null
  },
  pickImagePaths: async () => {
    const selected = await open({
      multiple: true,
      title: "选择要识别的图片（可多选）",
      filters: IMAGE_FILTERS,
    })
    if (!selected) return null
    return Array.isArray(selected) ? selected : [selected]
  },
  pickImageDirectory: async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "选择要批量识别的图片文件夹",
    })
    return typeof selected === "string" ? selected : null
  },
  scanImages: (directory, options) =>
    invoke<RecognitionScanResult>("scan_recognition_images", {
      directory,
      recursive: options?.recursive ?? true,
    }),
  getImagePreviewUrl: (path) => convertFileSrc(path),
  subscribeImageDrag: async (handlers) => {
    const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
      const payload = event.payload
      if (payload.type === "enter" || payload.type === "over") {
        handlers.onDragActive(true)
      } else if (payload.type === "leave") {
        handlers.onDragActive(false)
      } else if (payload.type === "drop") {
        handlers.onDragActive(false)
        if (payload.paths.length) handlers.onDrop(payload.paths)
      }
    })
    return () => unlisten()
  },
  recognizeImage: (path, topK) => invoke<RecognitionResult>("recognize_local_image", { path, topK }),
  recognizeCrop: () => Promise.reject(new Error("Windows 端使用本地整图识别，不上传裁切头像")),
  // 切换云端识别时读取本地图片原始字节并上传到 /wallpaper/recognition
  readImageFile: async (path): Promise<RecognitionImageRequest> => {
    const buffer = await invoke<ArrayBuffer>("read_recognition_image_file", { path })
    return { fileName: fileNameOf(path), bytes: new Uint8Array(buffer) }
  },
  recognizeImageFile: (request, topK) => recognizeCloudImage(request, topK),
})
