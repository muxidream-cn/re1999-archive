import { ref } from "vue"

import { getLive2DAdapter } from "@app/core/adapters/live2d"
import useSettings from "@app/core/hooks/useSettings"

/** 最近一次解析到的程序默认 Live2D 存储路径（设置目录下的 live2d 子文件夹） */
export const live2dDefaultResourcePath = ref("")

/** 是否正在解析默认存储路径 */
export const resolvingLive2DDefaultPath = ref(false)

let defaultPathPromise: Promise<string> | null = null

/**
 * 解析程序默认的 Live2D 存储路径，并缓存结果
 * @param force 是否强制重新解析（会重新调用后端确保目录存在）
 */
export const resolveLive2DDefaultResourcePath = (force = false): Promise<string> => {
  if (live2dDefaultResourcePath.value && !force) return Promise.resolve(live2dDefaultResourcePath.value)
  if (defaultPathPromise) return defaultPathPromise
  const adapter = getLive2DAdapter()
  if (!adapter.supported) return Promise.resolve("")
  resolvingLive2DDefaultPath.value = true
  defaultPathPromise = adapter
    .getDefaultResourcePath()
    .then((path) => {
      live2dDefaultResourcePath.value = path.trim()
      return live2dDefaultResourcePath.value
    })
    .catch((error) => {
      console.error("获取默认 Live2D 存储路径失败:", error)
      return ""
    })
    .finally(() => {
      resolvingLive2DDefaultPath.value = false
      defaultPathPromise = null
    })
  return defaultPathPromise
}

/** 未显式配置资源路径时写入默认存储路径 */
export const ensureDefaultLive2DResourcePath = () => {
  const settings = useSettings()
  if (settings.getValue("live2d.resourcePath").trim()) return
  void resolveLive2DDefaultResourcePath().then((path) => {
    if (path && !settings.getValue("live2d.resourcePath").trim()) settings.setValue("live2d.resourcePath", path)
  })
}

/** 将资源路径重置为程序默认存储路径并写回本地设置 */
export const resetLive2DResourcePath = async () => {
  const path = await resolveLive2DDefaultResourcePath(true)
  if (!path) throw new Error("当前平台暂不支持默认 Live2D 存储路径")
  useSettings().setValue("live2d.resourcePath", path)
  return path
}

/**
 * 从本地已安装模型中选择默认模型
 * - 优先使用设置中指定的默认桌宠模型
 * - 未设置或已不存在时回落到约定模型 300301_hujisheng，再回落到第一个模型
 * @param models 本地扫描到的模型相对目录标识列表
 * @param preferred 设置中的默认桌宠模型
 * @returns 选中的模型标识；列表为空时返回空字符串
 */
export const pickDefaultLive2DModel = (models: string[], preferred = ""): string => {
  if (!models.length) return ""
  const wanted = preferred.trim()
  if (wanted && models.includes(wanted)) return wanted
  const fallback = models.find((model) => model === "300301_hujisheng" || model.endsWith("/300301_hujisheng"))
  return fallback ?? models[0]
}

/** 是否正在自动启动的判定结果（避免重复调用） */
let autoStartPetTask: Promise<void> | null = null

/** 正在执行的打开默认桌宠任务（避免并发重复打开） */
let openDefaultPetTask: Promise<void> | null = null

/**
 * 打开设置中的默认桌宠
 * - 资源路径为空时先解析程序默认路径
 * - 默认桌宠模型未安装时回落到约定模型 / 第一个已安装模型
 * - 已有桌宠会话时不重复打开
 * - 未配置资源路径、未安装任何模型、平台不支持或打开失败时 Promise 会被拒绝
 */
export const openDefaultLive2DPet = (): Promise<void> => {
  if (openDefaultPetTask) return openDefaultPetTask
  openDefaultPetTask = (async () => {
    const adapter = getLive2DAdapter()
    if (!adapter.supported || !adapter.canUseDesktopPet) throw new Error("当前平台暂不支持桌宠")
    const settings = useSettings()
    let root = settings.getValue("live2d.resourcePath").trim()
    if (!root) root = (await resolveLive2DDefaultResourcePath()).trim()
    if (!root) throw new Error("请先配置 Live2D 资源文件夹")
    const models = await adapter.listModels(root)
    if (!models.length) throw new Error("资源文件夹中未发现已安装的模型")
    const existing = await adapter.getDesktopPetSession().catch(() => null)
    if (existing) return
    const target = pickDefaultLive2DModel(models, settings.getValue("live2d.defaultPetModel"))
    if (!target) throw new Error("未找到可用的默认桌宠模型")
    await adapter.openDesktopPet(root, target)
  })().finally(() => {
    openDefaultPetTask = null
  })
  return openDefaultPetTask
}

/**
 * 按设置自动打开默认桌宠（应用启动时调用）
 * - 桌宠模式或“桌宠随程序启动”关闭、当前平台不支持桌宠时直接跳过
 * - 打开失败只记录日志，不阻塞启动
 */
export const autoStartLive2DPet = (): Promise<void> => {
  if (autoStartPetTask) return autoStartPetTask
  autoStartPetTask = (async () => {
    const adapter = getLive2DAdapter()
    if (!adapter.supported || !adapter.canUseDesktopPet) return
    const settings = useSettings()
    if (!settings.getValue("live2d.petMode")) return
    if (!settings.getValue("live2d.petAutoStart")) return
    await openDefaultLive2DPet()
  })()
    .catch((error) => {
      console.warn("自动启动默认桌宠失败:", error)
    })
    .finally(() => {
      autoStartPetTask = null
    })
  return autoStartPetTask
}
