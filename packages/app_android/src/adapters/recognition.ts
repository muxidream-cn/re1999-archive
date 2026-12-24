import {
  recognizeCloudImage,
  type RecognitionAdapter,
  type RecognitionImageRequest,
  type RecognitionModelEvent,
  type RecognitionModelStatus,
  type RecognitionResult,
  type RecognitionRuntimeConfig,
  type RecognitionRuntimeConfigState,
  type RecognitionScanImage,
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
import { BaseDirectory, mkdir, readDir, readFile, remove, writeFile } from "@tauri-apps/plugin-fs"
import { toast } from "vue-sonner"

const IMAGE_FILTERS = [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] }]
const SUPPORTED_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "bmp", "gif"])
const RECOGNITION_DIR_NAME = "recognition"
/** 相册 content:// URI 无后缀，归一化后的图片缓存目录（相对 AppLocalData） */
const IMAGE_CACHE_DIR = "files/recognition-images"
/** 单张图片大小上限（与服务端云端识别、界面提示一致） */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
/** 批量选择图片时的内部目录标识（Android 无原生目录选择，用多选 URI 列表代替） */
const BATCH_SELECTION_MARKER = "android-batch://selected"
/** 批量图片数量上限（与桌面端扫描一致） */
const MAX_SCAN_IMAGES = 3000
/** 暂存多选图片 URI，供紧随其后的 scanImages 消费 */
let pendingBatchUris: string[] = []

/**
 * 从路径取文件名（兼容 Android content:// URI）
 * @param path 本地文件路径
 */
const fileNameOf = (path: string) => {
  const normalized = path.replace(/\\/g, "/")
  const index = normalized.lastIndexOf("/")
  return index < 0 ? normalized : normalized.slice(index + 1)
}

/**
 * 取路径扩展名（小写）
 * @param path 本地文件路径
 */
const extensionOf = (path: string) => {
  const name = fileNameOf(path)
  const index = name.lastIndexOf(".")
  return index < 0 ? "" : name.slice(index + 1).toLowerCase()
}

/**
 * 尽力解码百分号转义：存在非法 % 序列时只解码 ASCII 转义，不整串放弃
 * @param value 待解码字符串
 */
const decodePercentOnce = (value: string) => {
  // 兼容 %uXXXX 风格转义（如 %u002F）
  const normalized = value.replace(/%u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
  try {
    return decodeURIComponent(normalized)
  } catch {
    return normalized.replace(/%([0-9a-f]{2})/gi, (match, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return code < 0x80 ? String.fromCharCode(code) : match
    })
  }
}

/**
 * 从 URI/路径提取可展示的图片文件名
 * - Android 多选返回的 content:// URI 末段可能是编码后的完整路径（如 raw%3A%2Fstorage%2F...），
 *   且可能被多次编码、%uXXXX 转义、\/ 转义或 \u002F 转义，需要反复解码后再按分隔符取最后一段
 * - 去掉 provider id 前缀（如 primary:、image:），避免把地址当作文件名
 * @param uri 选择器返回的 URI 或本地路径
 */
const displayNameOf = (uri: string) => {
  // 兼容 JSON/正则转义的斜杠：\/、\\、\u002F、\u005C
  let value = uri
    .replace(/\\+\//g, "/")
    .replace(/\\\\/g, "/")
    .replace(/\\u002f/gi, "/")
    .replace(/\\u005c/gi, "/")
  for (let pass = 0; pass < 4; pass += 1) {
    const next = decodePercentOnce(value)
    if (next === value) break
    value = next
  }
  // 兜底处理未能解码的百分号斜杠
  value = value.replace(/%2f/gi, "/").replace(/%5c/gi, "/")
  const withoutQuery = value.split(/[?#]/)[0] ?? ""
  const segments = withoutQuery.split(/[\\/]/).filter(Boolean)
  const last = segments[segments.length - 1] ?? ""
  const colonIndex = last.lastIndexOf(":")
  return colonIndex >= 0 ? last.slice(colonIndex + 1) : last
}

/**
 * 供服务端推断 MIME 的图片文件名：无受支持扩展名时回退为 image.jpg
 * @param path 本地文件路径
 */
const imageFileNameOf = (path: string) => (SUPPORTED_EXTENSIONS.has(extensionOf(path)) ? fileNameOf(path) : "image.jpg")

/**
 * 从指定偏移起比对字节签名
 * @param bytes 图片字节
 * @param offset 起始偏移
 * @param signature 签名字节数组
 */
const matchesAt = (bytes: Uint8Array, offset: number, signature: number[]) => signature.every((value, index) => bytes[offset + index] === value)

/**
 * 按文件头魔数判断真实图片格式；无法识别时返回 null
 * @param bytes 图片字节
 */
const extensionFromMagic = (bytes: Uint8Array): string | null => {
  if (matchesAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png"
  if (matchesAt(bytes, 0, [0xff, 0xd8, 0xff])) return "jpg"
  if (matchesAt(bytes, 0, [0x47, 0x49, 0x46, 0x38])) return "gif"
  if (matchesAt(bytes, 0, [0x42, 0x4d])) return "bmp"
  if (matchesAt(bytes, 0, [0x52, 0x49, 0x46, 0x46]) && matchesAt(bytes, 8, [0x57, 0x45, 0x42, 0x50])) return "webp"
  return null
}

/**
 * 生成缓存文件名用的随机 id（兼容非安全上下文下缺少 crypto.randomUUID）
 */
const randomId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

/** 清空归一化缓存目录（批量导入前调用，避免旧图残留） */
const clearImageCache = async () => {
  try {
    await mkdir(IMAGE_CACHE_DIR, { baseDir: BaseDirectory.AppLocalData, recursive: true })
    const entries = await readDir(IMAGE_CACHE_DIR, { baseDir: BaseDirectory.AppLocalData })
    await Promise.allSettled(entries.map((entry) => remove(`${IMAGE_CACHE_DIR}/${entry.name}`, { baseDir: BaseDirectory.AppLocalData })))
  } catch (error) {
    console.warn("清理角色识别图片缓存失败:", error)
  }
}

/**
 * 清理归一化缓存目录里的旧文件，只保留当前图片（单图选择时调用）
 * @param keepFileName 需要保留的文件名
 */
const clearStaleImageCache = async (keepFileName: string) => {
  try {
    const entries = await readDir(IMAGE_CACHE_DIR, { baseDir: BaseDirectory.AppLocalData })
    await Promise.allSettled(
      entries
        .filter((entry) => entry.name !== keepFileName)
        .map((entry) => remove(`${IMAGE_CACHE_DIR}/${entry.name}`, { baseDir: BaseDirectory.AppLocalData }))
    )
  } catch (error) {
    console.warn("清理角色识别图片缓存失败:", error)
  }
}

/**
 * 把选择器/拖入返回的 content:// URI 归一化为带真实后缀的本地文件：
 * - 已是受支持后缀的普通路径直接复用，避免重复拷贝
 * - 否则读取字节按魔数判定真实格式并写入应用缓存目录，使后续扩展名校验、convertFileSrc 预览、
 *   plugin-fs 与 Rust 回退读文件都能按常规路径工作
 * @param path 选择器或拖入事件返回的路径/URI
 * @param clearOthers 写入后是否清理缓存目录中的其他图片（批量导入时传 false）
 */
const normalizeImagePath = async (path: string, clearOthers = true): Promise<string | null> => {
  if (!path) return null
  if (!path.startsWith("content://") && SUPPORTED_EXTENSIONS.has(extensionOf(path))) return path

  const bytes = await readFile(path)
  if (bytes.byteLength === 0) throw new Error("图片文件为空")
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("图片文件过大（上限 10 MB）")
  const extension = extensionFromMagic(bytes)
  if (!extension) {
    const head = Array.from(bytes.subarray(0, 12), (value) => value.toString(16).padStart(2, "0")).join(" ")
    throw new Error(`不支持的图片格式（文件头：${head}），仅支持 png / jpg / jpeg / webp / bmp / gif`)
  }

  await mkdir(IMAGE_CACHE_DIR, { baseDir: BaseDirectory.AppLocalData, recursive: true })
  const fileName = `${randomId()}.${extension}`
  await writeFile(`${IMAGE_CACHE_DIR}/${fileName}`, bytes, { baseDir: BaseDirectory.AppLocalData })
  if (clearOthers) void clearStaleImageCache(fileName)
  return join(await appLocalDataDir(), IMAGE_CACHE_DIR, fileName)
}

/**
 * Android 端角色识别适配器
 * - 本地推理与模型版本管理复用 app_tauri 的 recognition 模块（与桌面端同口径）
 * - 云端整图识别仍可用，可在识别页切换推理方式
 * - 受 Android 分区存储限制，模型固定在应用私有目录，不支持自定义资源文件夹
 */
export const createAndroidRecognitionAdapter = (): RecognitionAdapter => ({
  kind: "local",
  supported: true,
  localInferenceAvailable: true,
  cloudInferenceAvailable: true,
  resourceFolderSelectionAvailable: false,
  directoryScanAvailable: false,
  multiSelectAvailable: true,
  maxImageCount: 3000,
  localMaxImageMb: 10,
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
  getRuntimeConfigs: () => invoke<RecognitionRuntimeConfigState>("get_recognition_runtime_configs"),
  setRuntimeConfigShared: (shared) => invoke<RecognitionRuntimeConfigState>("set_recognition_runtime_config_shared", { shared }),
  saveRuntimeConfig: (version, config: RecognitionRuntimeConfig) =>
    invoke<RecognitionRuntimeConfigState>("save_recognition_runtime_config", { version, config }),
  subscribeModelEvents: async (handlers) => {
    const unlisten = await listen<RecognitionModelEvent>("recognition-model-install", (event) => handlers.onEvent(event.payload))
    return () => unlisten()
  },
  /** Android 受分区存储限制，模型固定存放于应用私有目录 */
  pickDirectory: async () => null,
  getDefaultResourcePath: async () => {
    try {
      return await invoke<string>("get_recognition_default_resource_path")
    } catch (error) {
      console.warn("调用默认角色识别资源目录命令失败，回退到应用本地数据目录计算:", error)
      return join(await appLocalDataDir(), RECOGNITION_DIR_NAME)
    }
  },
  openResourceFolder: (root) => invoke<void>("open_recognition_resource_folder", { root }),
  /** Android 固定使用应用私有默认目录，忽略历史自定义路径设置 */
  setResourceRoot: async () => {},
  pickImagePath: async () => {
    const selected = await open({
      multiple: false,
      title: "选择要识别的图片",
      filters: IMAGE_FILTERS,
    })
    if (typeof selected !== "string") return null
    return normalizeImagePath(selected)
  },
  /**
   * Android 的 plugin-dialog 仅有 ACTION_GET_CONTENT，无法选择系统目录；
   * 用多选图片替代，并把 URI 列表暂存给随后的 scanImages 归一化
   */
  pickImageDirectory: async () => {
    const selected = await open({
      multiple: true,
      title: "选择要批量识别的图片",
      filters: IMAGE_FILTERS,
    })
    const uris = Array.isArray(selected) ? selected : selected ? [selected] : []
    if (!uris.length) return null
    pendingBatchUris = uris
    return BATCH_SELECTION_MARKER
  },
  scanImages: async (directory, options) => {
    if (directory.trim() !== BATCH_SELECTION_MARKER) {
      return invoke<RecognitionScanResult>("scan_recognition_images", {
        directory,
        recursive: options?.recursive ?? true,
      })
    }
    const uris = pendingBatchUris
    pendingBatchUris = []
    await clearImageCache()
    const images: RecognitionScanImage[] = []
    const failures: string[] = []
    for (const [index, uri] of uris.entries()) {
      try {
        const path = await normalizeImagePath(uri, false)
        if (!path) continue
        const rawName = displayNameOf(uri)
        const relPath = /\.(png|jpe?g|webp|bmp|gif)$/i.test(rawName) ? rawName : `图片 ${index + 1}`
        images.push({ path, relPath })
        if (images.length >= MAX_SCAN_IMAGES) break
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error))
      }
    }
    if (failures.length) {
      console.warn("角色识别批量导入跳过部分图片:", failures)
      toast.warning(`已导入 ${images.length} 张，${failures.length} 张不支持或读取失败`)
    }
    return {
      dir: `已选 ${images.length} 张图片`,
      images,
      truncated: uris.length > MAX_SCAN_IMAGES,
    }
  },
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
        if (payload.paths.length) {
          void (async () => {
            try {
              const paths = await Promise.all(payload.paths.map((path) => normalizeImagePath(path)))
              const normalized = paths.filter((path): path is string => Boolean(path))
              if (normalized.length) handlers.onDrop(normalized)
            } catch (error) {
              console.error("归一化拖入图片失败:", error)
              toast.error(error instanceof Error ? error.message : String(error))
            }
          })()
        }
      }
    })
    return () => unlisten()
  },
  recognizeImage: (path, topK) => invoke<RecognitionResult>("recognize_local_image", { path, topK }),
  recognizeCrop: () => Promise.reject(new Error("Android 端使用云端整图识别，不上传裁切头像")),
  /**
   * 优先用 plugin-fs 读取（支持 Android content:// URI），失败回退 Rust 命令
   * @param path 本地文件路径
   */
  readImageFile: async (path): Promise<RecognitionImageRequest> => {
    let bytes: Uint8Array
    try {
      bytes = await readFile(path)
    } catch (error) {
      console.warn("通过 plugin-fs 读取图片失败，回退到 Rust 命令:", error)
      const buffer = await invoke<ArrayBuffer>("read_recognition_image_file", { path })
      bytes = new Uint8Array(buffer)
    }
    return { fileName: imageFileNameOf(path), bytes }
  },
  recognizeImageFile: (request, topK) => recognizeCloudImage(request, topK),
})
