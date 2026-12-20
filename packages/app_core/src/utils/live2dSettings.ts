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
