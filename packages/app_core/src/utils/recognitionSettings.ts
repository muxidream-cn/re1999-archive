import { ref } from "vue"

import { getRecognitionAdapter } from "@app/core/adapters/recognition"
import useSettings from "@app/core/hooks/useSettings"

/** 最近一次解析到的程序默认角色识别资源存储路径（`app_local_data_dir()/recognition`） */
export const recognitionDefaultResourcePath = ref("")

/** 是否正在解析默认存储路径 */
export const resolvingRecognitionDefaultPath = ref(false)

let defaultPathPromise: Promise<string> | null = null

/**
 * 解析程序默认的角色识别资源存储路径，并缓存结果
 * @param force 是否强制重新解析（会重新调用后端确保目录存在）
 */
export const resolveRecognitionDefaultResourcePath = (force = false): Promise<string> => {
  if (recognitionDefaultResourcePath.value && !force) return Promise.resolve(recognitionDefaultResourcePath.value)
  if (defaultPathPromise) return defaultPathPromise
  const adapter = getRecognitionAdapter()
  if (!adapter.supported) return Promise.resolve("")
  resolvingRecognitionDefaultPath.value = true
  defaultPathPromise = adapter
    .getDefaultResourcePath()
    .then((path) => {
      recognitionDefaultResourcePath.value = path.trim()
      return recognitionDefaultResourcePath.value
    })
    .catch((error) => {
      console.error("获取默认角色识别资源路径失败:", error)
      return ""
    })
    .finally(() => {
      resolvingRecognitionDefaultPath.value = false
      defaultPathPromise = null
    })
  return defaultPathPromise
}

/** 未显式配置资源路径时写入默认存储路径 */
export const ensureDefaultRecognitionResourcePath = () => {
  const settings = useSettings()
  if (settings.getValue("recognition.resourcePath").trim()) return
  void resolveRecognitionDefaultResourcePath().then((path) => {
    if (path && !settings.getValue("recognition.resourcePath").trim()) settings.setValue("recognition.resourcePath", path)
  })
}

/** 将资源路径重置为程序默认存储路径并写回本地设置 */
export const resetRecognitionResourcePath = async () => {
  const path = await resolveRecognitionDefaultResourcePath(true)
  if (!path) throw new Error("当前平台暂不支持默认角色识别存储路径")
  useSettings().setValue("recognition.resourcePath", path)
  return path
}
