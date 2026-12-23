import { readonly, shallowRef } from "vue"
import { toast } from "vue-sonner"

import { getLive2DAdapter, type Live2DCacheUsage } from "@app/core/adapters/live2d"
import useSettings from "@app/core/hooks/useSettings"
import { getLocalLive2DImportSource, setLocalLive2DImportSource, WEB_LOCAL_LIVE2D_ROOT } from "@app/core/utils/live2dCache"

interface UseWebLive2DLocalLibraryOptions {
  /** 是否在创建时立即读取本地库模型与占用（仅需要导入操作时可关闭） */
  autoLoad?: boolean
}

const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

/**
 * 浏览器本地导入库（`web-local://live2d`）的状态与操作
 * - 导入目录会整体替换本地库并写入 IndexedDB
 * - 支持删除单个本地模型、一键清除本地缓存、统计占用
 * @param options 行为选项
 */
export default function useWebLive2DLocalLibrary(options: UseWebLive2DLocalLibraryOptions = {}) {
  const { autoLoad = true } = options
  const settings = useSettings()
  const adapter = getLive2DAdapter()

  const models = shallowRef<readonly string[]>([])
  const loadingModels = shallowRef(false)
  const listError = shallowRef("")
  const usage = shallowRef<Live2DCacheUsage | null>(null)
  const loadingUsage = shallowRef(false)
  const importing = shallowRef(false)
  const reloading = shallowRef(false)
  const clearing = shallowRef(false)
  const deletingModel = shallowRef("")
  const actionError = shallowRef("")
  /** 最近一次导入的本地文件夹名称（浏览器仅可获取目录名） */
  const importSource = shallowRef(getLocalLive2DImportSource())
  let modelsSeed = 0
  let usageSeed = 0

  /** 重新读取导入来源名称 */
  const refreshImportSource = () => {
    importSource.value = getLocalLive2DImportSource()
  }

  /** 读取本地库中已导入的模型目录 */
  const refreshModels = async () => {
    const seed = ++modelsSeed
    listError.value = ""
    loadingModels.value = true
    try {
      const result = await adapter.listModels(WEB_LOCAL_LIVE2D_ROOT)
      if (seed !== modelsSeed) return
      models.value = result
    } catch (error) {
      if (seed !== modelsSeed) return
      models.value = []
      listError.value = messageOf(error, "读取本地模型列表失败")
      console.error("读取浏览器本地 Live2D 模型失败:", error)
    } finally {
      if (seed === modelsSeed) loadingModels.value = false
    }
  }

  /** 统计本地库占用（本地根对应缓存条目） */
  const refreshUsage = async () => {
    const reader = adapter.getResourceCacheUsage
    if (!reader) {
      usage.value = null
      return
    }
    const seed = ++usageSeed
    loadingUsage.value = true
    try {
      const list = await reader()
      if (seed !== usageSeed) return
      usage.value = list.find((entry) => entry.root === WEB_LOCAL_LIVE2D_ROOT) ?? null
    } catch (error) {
      if (seed !== usageSeed) return
      console.error("统计浏览器本地 Live2D 缓存失败:", error)
    } finally {
      if (seed === usageSeed) loadingUsage.value = false
    }
  }

  const refresh = async () => {
    refreshImportSource()
    await Promise.all([refreshModels(), refreshUsage()])
  }

  /** 选择本地目录并导入（整体替换本地库） */
  const importLocal = async (): Promise<boolean> => {
    if (importing.value || reloading.value) return false
    importing.value = true
    actionError.value = ""
    try {
      const root = await adapter.pickDirectory()
      if (!root) return false
      refreshImportSource()
      settings.setValue("live2d.resourcePath", root)
      const found = await adapter.listModels(root).catch(() => [] as string[])
      models.value = found
      await refreshUsage()
      toast.success(found.length ? `已导入本地模型，共 ${found.length} 个模型` : "已导入本地模型目录")
      return true
    } catch (error) {
      const message = messageOf(error, "导入本地模型失败")
      actionError.value = message
      toast.error(message)
      console.error("导入 Live2D 本地模型失败:", error)
      return false
    } finally {
      importing.value = false
    }
  }

  /** 重新读取上次导入的本地目录并整体刷新本地库 */
  const reloadLocal = async (): Promise<boolean> => {
    if (importing.value || reloading.value) return false
    const reloader = adapter.reimportLocalDirectory
    if (!reloader) {
      const message = "当前平台不支持重新加载本地目录"
      toast.error(message)
      return false
    }
    reloading.value = true
    actionError.value = ""
    try {
      const root = await reloader()
      if (!root) {
        toast.error("浏览器未保存上次目录的访问句柄，请点击「导入」重新选择文件夹")
        return false
      }
      refreshImportSource()
      const found = await adapter.listModels(root).catch(() => [] as string[])
      models.value = found
      await refreshUsage()
      toast.success(found.length ? `已重新加载本地模型，共 ${found.length} 个模型` : "已重新加载本地目录")
      return true
    } catch (error) {
      const message = messageOf(error, "重新加载本地模型失败")
      actionError.value = message
      toast.error(message)
      console.error("重新加载浏览器本地 Live2D 目录失败:", error)
      return false
    } finally {
      reloading.value = false
    }
  }

  /** 一键清除浏览器本地模型库缓存与导入来源记录 */
  const clearLocalCache = async (): Promise<boolean> => {
    if (clearing.value || importing.value || reloading.value) return false
    const clearer = adapter.clearResourceRootCache
    if (!clearer) {
      const message = "当前平台不支持清除本地模型缓存"
      actionError.value = message
      toast.error(message)
      return false
    }
    clearing.value = true
    actionError.value = ""
    try {
      await clearer(WEB_LOCAL_LIVE2D_ROOT)
      setLocalLive2DImportSource("")
      refreshImportSource()
      if ((settings.getValue("live2d.resourcePath") ?? "").trim() === WEB_LOCAL_LIVE2D_ROOT) {
        settings.setValue("live2d.resourcePath", "")
      }
      await refresh()
      toast.success("已清除本地模型缓存")
      return true
    } catch (error) {
      const message = messageOf(error, "清除本地模型缓存失败")
      actionError.value = message
      toast.error(message)
      console.error("清除浏览器本地 Live2D 缓存失败:", error)
      return false
    } finally {
      clearing.value = false
    }
  }

  /**
   * 删除本地库中的指定模型
   * @param modelPath 模型相对目录标识
   */
  const deleteModel = async (modelPath: string): Promise<boolean> => {
    if (deletingModel.value) return false
    deletingModel.value = modelPath
    actionError.value = ""
    try {
      await adapter.deleteModel(WEB_LOCAL_LIVE2D_ROOT, modelPath)
      await refresh()
      toast.success(`已删除本地模型：${modelPath}`)
      return true
    } catch (error) {
      const message = messageOf(error, "删除本地模型失败")
      actionError.value = message
      toast.error(message)
      console.error("删除本地 Live2D 模型失败:", error)
      return false
    } finally {
      deletingModel.value = ""
    }
  }

  if (autoLoad) void refresh()

  return {
    importSource: readonly(importSource),
    models: readonly(models),
    loadingModels: readonly(loadingModels),
    listError: readonly(listError),
    usage: readonly(usage),
    loadingUsage: readonly(loadingUsage),
    importing: readonly(importing),
    reloading: readonly(reloading),
    clearing: readonly(clearing),
    deletingModel: readonly(deletingModel),
    actionError: readonly(actionError),
    refresh,
    refreshModels,
    refreshUsage,
    importLocal,
    reloadLocal,
    clearLocalCache,
    deleteModel,
  }
}
