import type { Live2DResourceAdapter } from "@app/core/adapters/live2d"

/** Live2D model3.json 运行时用到的字段 */
export interface Live2DModelJSON {
  Version?: number
  Name?: string
  FileReferences?: {
    Moc?: string
    Textures?: string[]
    Physics?: string | null
    Pose?: string | null
    DisplayInfo?: string | null
    UserData?: string | null
    Expressions?: { Name?: string; File?: string }[]
    Motions?: Record<string, { File?: string; Sound?: string }[]>
  }
  Groups?: { Target?: string; Name?: string; Ids?: string[] }[]
}

/** 舞台加载状态 */
export type Live2DStageStatus = "loading" | "ready" | "error"

/** 模型就绪后提供给控制区的元数据 */
export interface Live2DModelInfo {
  /** 动作组名称列表 */
  motions: string[]
  /** 去重后的表情名称列表 */
  expressions: string[]
  /** 当前使用的待机动作组 */
  idleMotionGroup: string
}

/** 舞台组件通过 ref 暴露的控制方法 */
export interface Live2DStageHandle {
  playMotion: (group: string, no?: number) => Promise<void>
  setExpression: (expressionId: string) => void
  /**
   * 命中检测：判断坐标是否落在模型实际绘制的像素上
   * @param clientX 视口横坐标
   * @param clientY 视口纵坐标
   */
  hitTest: (clientX: number, clientY: number) => boolean
}

interface Live2DAssetBundle {
  modelJSON: Live2DModelJSON
  resourceUrls: Map<string, string>
  revoke: () => void
}

declare global {
  interface Window {
    Live2DCubismCore?: unknown
  }
}

const CORE_SCRIPT_ID = "app-core-live2dcubism-core"
const CORE_SCRIPT_SRC = "/live2d/Core/live2dcubismcore.js"

let coreLoadPromise: Promise<void> | null = null

/** 按需加载同源 Cubism 5 R5 Core（全局缓存加载 Promise） */
export const loadCubismCore = (): Promise<void> => {
  if (typeof window === "undefined") return Promise.reject(new Error("Live2D 仅可在浏览器环境加载"))
  if (window.Live2DCubismCore) return Promise.resolve()
  if (coreLoadPromise) return coreLoadPromise
  coreLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(CORE_SCRIPT_ID) as HTMLScriptElement | null
    const script = existing ?? document.createElement("script")
    const cleanup = () => {
      script.removeEventListener("load", onLoad)
      script.removeEventListener("error", onError)
    }
    const onLoad = () => {
      cleanup()
      if (!window.Live2DCubismCore) {
        coreLoadPromise = null
        reject(new Error("Live2D Core 已加载但未初始化成功"))
        return
      }
      resolve()
    }
    const onError = () => {
      cleanup()
      script.remove()
      coreLoadPromise = null
      reject(new Error("加载 Live2D Core 失败，请检查应用资源是否完整"))
    }
    script.addEventListener("load", onLoad)
    script.addEventListener("error", onError)
    if (!existing) {
      script.id = CORE_SCRIPT_ID
      script.src = CORE_SCRIPT_SRC
      script.async = true
      document.head.appendChild(script)
    }
  })
  return coreLoadPromise
}

/**
 * 规范化模型内相对资源路径，统一使用正斜杠并去除开头的 "./" 或 "/"
 * @param file 原始路径
 */
export const normalizeLive2DFilePath = (file: string): string =>
  file
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "")

const MODEL_FILE_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".json": "application/json",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
}

/**
 * 按扩展名推断模型资源 MIME 类型
 * @param file 资源相对路径
 */
const getModelFileMimeType = (file: string): string =>
  MODEL_FILE_MIME_TYPES[file.slice(file.lastIndexOf(".")).toLowerCase()] ?? "application/octet-stream"

/**
 * 从 model3.json 收集需要读取的相对资源路径（不含 model3.json 自身）
 * @param modelJSON 解析后的模型配置
 */
const collectModelFiles = (modelJSON: Live2DModelJSON): string[] => {
  const files = new Set<string>()
  const add = (file?: string | null) => {
    if (file?.trim()) files.add(normalizeLive2DFilePath(file))
  }
  const references = modelJSON.FileReferences
  if (!references) throw new Error("model3.json 缺少 FileReferences 配置")
  if (!references.Moc) throw new Error("model3.json 缺少 Moc 配置")
  add(references.Moc)
  references.Textures?.forEach(add)
  add(references.Physics)
  add(references.Pose)
  add(references.UserData)
  references.Expressions?.forEach((item) => add(item.File))
  Object.values(references.Motions ?? {}).forEach((group) => {
    group.forEach((item) => {
      add(item.File)
      add(item.Sound)
    })
  })
  return [...files]
}

/**
 * 读取模型 JSON 及其引用的全部资源字节，生成 Blob URL 映射
 * @param adapter 当前平台资源适配器
 * @param root 用户配置的资源根目录
 * @param modelPath 模型相对目录，支持旧 `<role>` 与新 `<repo>/<role>` 布局
 * @param isCancelled 加载过程中是否已取消
 */
export const loadLive2DAssetBundle = async (
  adapter: Live2DResourceAdapter,
  root: string,
  modelPath: string,
  isCancelled?: () => boolean
): Promise<Live2DAssetBundle> => {
  const normalizedModelPath = modelPath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
  const modelName = normalizedModelPath.split("/").pop() ?? normalizedModelPath
  if (!normalizedModelPath || !modelName) throw new Error("尚未选择 Live2D 模型")
  const modelFile = `${normalizedModelPath}/${modelName}.model3.json`
  const modelBytes = await adapter.readFile(root, modelFile)
  if (isCancelled?.()) throw new Error("Live2D 加载已取消")
  let modelJSON: Live2DModelJSON
  try {
    modelJSON = JSON.parse(new TextDecoder().decode(modelBytes)) as Live2DModelJSON
  } catch (error) {
    throw new Error(`解析 ${modelName}.model3.json 失败：${error instanceof Error ? error.message : String(error)}`)
  }
  const files = collectModelFiles(modelJSON)
  const resourceUrls = new Map<string, string>()
  const revokeAll = () => {
    for (const url of resourceUrls.values()) URL.revokeObjectURL(url)
    resourceUrls.clear()
  }
  try {
    await Promise.all(
      files.map(async (file) => {
        const bytes = await adapter.readFile(root, `${normalizedModelPath}/${file}`)
        if (isCancelled?.()) return
        const buffer = new ArrayBuffer(bytes.byteLength)
        new Uint8Array(buffer).set(bytes)
        resourceUrls.set(file, URL.createObjectURL(new Blob([buffer], { type: getModelFileMimeType(file) })))
      })
    )
    if (isCancelled?.()) throw new Error("Live2D 加载已取消")
    return { modelJSON, resourceUrls, revoke: revokeAll }
  } catch (error) {
    revokeAll()
    throw error
  }
}

/**
 * 读取模型的动作组名称列表
 * @param modelJSON 解析后的模型配置
 */
export const getLive2DMotionGroups = (modelJSON: Live2DModelJSON): string[] => Object.keys(modelJSON.FileReferences?.Motions ?? {})

/**
 * 读取去重后的表情名称列表
 * @param modelJSON 解析后的模型配置
 */
export const getLive2DExpressionNames = (modelJSON: Live2DModelJSON): string[] => {
  const names = (modelJSON.FileReferences?.Expressions ?? []).map((item) => item.Name).filter((name): name is string => Boolean(name?.trim()))
  return [...new Set(names)]
}

/**
 * 推断待机动作组：优先使用指定值，其次 Idle、b_idle，最后回退到首个动作组
 * @param modelJSON 模型配置
 * @param preferred 指定待机动作组
 */
export const resolveIdleMotionGroup = (modelJSON: Live2DModelJSON, preferred?: string): string => {
  const groups = getLive2DMotionGroups(modelJSON)
  if (preferred && groups.includes(preferred)) return preferred
  if (groups.includes("Idle")) return "Idle"
  if (groups.includes("b_idle")) return "b_idle"
  return groups[0] ?? "Idle"
}

/**
 * 组装舞台就绪事件使用的模型元数据
 * @param modelJSON 解析后的模型配置
 * @param preferredIdleGroup 指定待机动作组
 */
export const createLive2DModelInfo = (modelJSON: Live2DModelJSON, preferredIdleGroup?: string): Live2DModelInfo => ({
  motions: getLive2DMotionGroups(modelJSON),
  expressions: getLive2DExpressionNames(modelJSON),
  idleMotionGroup: resolveIdleMotionGroup(modelJSON, preferredIdleGroup),
})
