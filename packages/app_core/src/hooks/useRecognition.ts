import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue"
import { toast } from "vue-sonner"

import {
  getRecognitionAdapter,
  isRecognitionModelBusy,
  type RecognitionModelEvent,
  type RecognitionModelStatus,
  type RecognitionResult,
} from "@app/core/adapters/recognition"
import { api_get_role_all_info } from "@app/core/apis/role"
import useSettings from "@app/core/hooks/useSettings"

/** 支持的本地图片扩展名（与 Rust 侧校验一致） */
const ALLOWED_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "bmp", "gif"])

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
 * 错误对象转可展示文案
 * @param error 捕获到的异常
 */
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * 角色识别测试页的页级状态与副作用
 * - 模型资源管理（状态查询、订阅下载进度、下载/删除，版本管理在设置页）
 * - 本地图片选择与拖入、识别请求（防重复触发）
 * - 实时角色名映射（离线或接口失败时，界面只显示角色编号）
 */
export default function useRecognition() {
  const adapter = getRecognitionAdapter()
  const supported = adapter.supported
  const settings = useSettings()

  const modelStatus = ref<RecognitionModelStatus | null>(null)
  const pendingAction = ref(false)
  const dragActive = ref(false)
  const selectedPath = ref<string | null>(null)
  const previewUrl = ref("")
  const recognizing = ref(false)
  const result = shallowRef<RecognitionResult | null>(null)
  /** 当前查看的候选来源：头部编号或整图兜底 */
  const activeTarget = ref<number | "whole">(0)

  const roleNameMap = ref<Map<number, string>>(new Map())
  const rolesLoading = ref(false)
  const rolesError = ref<string | null>(null)

  let unsubscribeModel: (() => void) | null = null
  let unsubscribeDrag: (() => void) | null = null
  let disposed = false

  const modelReady = computed(() => modelStatus.value?.installed === true && modelStatus.value.state === "ready")
  const busy = computed(() => pendingAction.value || isRecognitionModelBusy(modelStatus.value))
  const previewFileName = computed(() => (selectedPath.value ? fileNameOf(selectedPath.value) : ""))
  const canRecognize = computed(() => supported && modelReady.value && !!selectedPath.value && !recognizing.value && !busy.value)

  /** 模型安装进度百分比（0-100） */
  const progressPercent = computed(() => {
    const status = modelStatus.value
    if (!status) return 0
    if (status.state === "verifying" || status.state === "ready") return 100
    if (status.state === "importing") {
      if (!status.totalBytes) return 100
      return Math.min(100, (status.downloadedBytes / status.totalBytes) * 100)
    }
    if (!status.totalBytes) return 0
    return Math.min(100, (status.downloadedBytes / status.totalBytes) * 100)
  })

  const refreshModelStatus = async () => {
    try {
      const status = await adapter.getModelStatus()
      if (!disposed) modelStatus.value = status
    } catch (error) {
      console.error("读取角色识别模型状态失败:", error)
      if (!disposed) toast.error(`读取模型状态失败：${messageOf(error)}`)
    }
  }

  const loadRoleNames = async () => {
    rolesLoading.value = true
    rolesError.value = null
    try {
      const response = await api_get_role_all_info()
      if (response.code !== 200) throw new Error(response.msg || "角色信息获取失败")
      const next = new Map<number, string>()
      for (const item of response.data?.role_list ?? []) next.set(item.id, item.name)
      if (!disposed) roleNameMap.value = next
    } catch (error) {
      console.error("加载角色名失败:", error)
      if (!disposed) rolesError.value = messageOf(error)
    } finally {
      if (!disposed) rolesLoading.value = false
    }
  }

  /**
   * 安装进度事件：实时更新进度，结算态时重新拉取完整状态
   * @param event 模型安装进度事件
   */
  const handleModelEvent = (event: RecognitionModelEvent) => {
    if (disposed) return
    const current = modelStatus.value
    if (current) {
      modelStatus.value = {
        ...current,
        state: event.state,
        // 安装/切换事件中的 version 是目标版本，不能覆盖当前生效版本
        targetVersion: event.version ?? current.targetVersion,
        currentFile: event.currentFile,
        downloadedBytes: event.downloadedBytes,
        totalBytes: event.totalBytes,
        filesCompleted: event.filesCompleted,
        filesTotal: event.filesTotal,
        error: event.error,
      }
    }
    if (event.state === "ready" || event.state === "notInstalled" || event.state === "failed") {
      void refreshModelStatus()
    }
  }

  const installModel = async () => {
    if (!supported || busy.value) return
    pendingAction.value = true
    try {
      const status = await adapter.installModel()
      if (!disposed) modelStatus.value = status
    } catch (error) {
      console.error("下载角色识别模型失败:", error)
      toast.error(messageOf(error))
      await refreshModelStatus()
    } finally {
      pendingAction.value = false
    }
  }

  const cancelInstall = async () => {
    try {
      await adapter.cancelInstall()
    } catch (error) {
      console.error("取消模型下载失败:", error)
      toast.error(messageOf(error))
    }
  }

  const removeModel = async () => {
    if (!supported || busy.value) return
    const confirmed = window.confirm("确定删除已安装的角色识别模型资源吗？删除当前模型、全部本地版本与暂存文件后，需要重新下载才能再次识别。")
    if (!confirmed) return
    pendingAction.value = true
    try {
      const status = await adapter.removeModel()
      if (disposed) return
      modelStatus.value = status
      result.value = null
    } catch (error) {
      console.error("删除角色识别模型失败:", error)
      toast.error(messageOf(error))
      await refreshModelStatus()
    } finally {
      pendingAction.value = false
    }
  }

  const selectImage = (path: string) => {
    const extension = path.toLowerCase().slice(path.lastIndexOf(".") + 1)
    if (!ALLOWED_IMAGE_EXTENSIONS.has(extension)) {
      toast.error("仅支持 png / jpg / jpeg / webp / bmp / gif 图片")
      return
    }
    selectedPath.value = path
    previewUrl.value = adapter.getImagePreviewUrl(path)
    result.value = null
    activeTarget.value = 0
  }

  const pickImage = async () => {
    if (!supported) return
    try {
      const path = await adapter.pickImagePath()
      if (path) selectImage(path)
    } catch (error) {
      console.error("选择图片失败:", error)
      toast.error(messageOf(error))
    }
  }

  const handleDrop = (paths: string[]) => {
    if (!paths.length) return
    const imagePath = paths.find((path) => {
      const extension = path.toLowerCase().slice(path.lastIndexOf(".") + 1)
      return ALLOWED_IMAGE_EXTENSIONS.has(extension)
    })
    if (!imagePath) {
      toast.error("拖入的文件不是受支持的图片（png / jpg / jpeg / webp / bmp / gif）")
      return
    }
    selectImage(imagePath)
  }

  const recognize = async () => {
    if (recognizing.value) return
    if (!modelReady.value) {
      toast.warning("请先完成模型资源的下载")
      return
    }
    if (!selectedPath.value) {
      toast.warning("请先选择要识别的图片")
      return
    }
    recognizing.value = true
    try {
      const output = await adapter.recognizeImage(selectedPath.value)
      if (disposed) return
      result.value = output
      activeTarget.value = output.heads.length ? 0 : "whole"
    } catch (error) {
      console.error("本地角色识别失败:", error)
      toast.error(messageOf(error))
    } finally {
      if (!disposed) recognizing.value = false
    }
  }

  const selectHead = (headIndex: number) => {
    activeTarget.value = headIndex
  }

  const selectTarget = (target: number | "whole") => {
    activeTarget.value = target
  }

  const init = async () => {
    if (!supported) {
      await refreshModelStatus()
      return
    }
    try {
      unsubscribeModel = await adapter.subscribeModelEvents({ onEvent: handleModelEvent })
    } catch (error) {
      console.error("订阅模型安装事件失败:", error)
    }
    try {
      unsubscribeDrag = await adapter.subscribeImageDrag({
        onDragActive: (active) => {
          if (!disposed) dragActive.value = active
        },
        onDrop: handleDrop,
      })
    } catch (error) {
      console.error("订阅图片拖入事件失败:", error)
    }
    await refreshModelStatus()
    void loadRoleNames()
  }

  // 设置页修改资源文件夹后：先让后端切换资源根目录，再刷新当前模型状态
  watch(
    () => settings.getValue("recognition.resourcePath"),
    async (next, previous) => {
      if (next.trim() === (previous ?? "").trim()) return
      if (!supported) return
      try {
        await adapter.setResourceRoot(next)
      } catch (error) {
        console.error("切换角色识别资源目录失败:", error)
        if (!disposed) toast.error(messageOf(error))
      }
      if (!disposed) await refreshModelStatus()
    }
  )

  onMounted(() => {
    void init()
  })

  onBeforeUnmount(() => {
    disposed = true
    unsubscribeModel?.()
    unsubscribeModel = null
    unsubscribeDrag?.()
    unsubscribeDrag = null
  })

  return {
    adapter,
    supported,
    modelStatus,
    modelReady,
    busy,
    pendingAction,
    progressPercent,
    dragActive,
    selectedPath,
    previewFileName,
    previewUrl,
    recognizing,
    result,
    activeTarget,
    roleNameMap,
    rolesLoading,
    rolesError,
    canRecognize,
    refreshModelStatus,
    installModel,
    cancelInstall,
    removeModel,
    pickImage,
    recognize,
    selectHead,
    selectTarget,
  }
}
