import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from "vue"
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

/** 识别条目状态 */
export type RecognitionItemStatus = "idle" | "loading" | "done" | "error"

/** 识别列表中的单张图片 */
export interface RecognitionItem {
  path: string
  relPath: string
  previewUrl: string
  status: RecognitionItemStatus
  result: RecognitionResult | null
  error: string | null
  activeTarget: number | "whole"
}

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
 * 取扩展名（小写）
 * @param path 本地文件路径
 */
const extensionOf = (path: string) => {
  const index = path.lastIndexOf(".")
  return index < 0 ? "" : path.slice(index + 1).toLowerCase()
}

/**
 * 错误对象转可展示文案
 * @param error 捕获到的异常
 */
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * 角色识别测试页的页级状态与副作用
 * - 模型资源管理（状态查询、订阅下载进度、下载/删除，版本管理在设置页）
 * - 图片条目列表：单图选择/拖入自动识别，或选择目录批量扫描与顺序识别
 * - 实时角色名映射（离线或接口失败时，界面只显示角色编号）
 */
export default function useRecognition() {
  const adapter = getRecognitionAdapter()
  const supported = adapter.supported
  const settings = useSettings()

  const modelStatus = shallowRef<RecognitionModelStatus | null>(null)
  const pendingAction = ref(false)
  const dragActive = ref(false)

  /** 推理方式（本地 / 云端）：读取设置项，默认本地 */
  const inferenceMode = computed<"local" | "cloud">(() => (settings.getValue("recognition.inferenceMode") === "cloud" ? "cloud" : "local"))
  /** 当前端是否具备云端识别能力：Web 端适配器本身为云端；本地端需提供读文件字节与上传方法 */
  const cloudAvailable = computed(() => {
    if (adapter.kind === "cloud") return adapter.supported
    return typeof adapter.readImageFile === "function" && typeof adapter.recognizeImageFile === "function"
  })
  /** 是否处于云端识别模式（设置选了云端且当前端支持） */
  const cloudMode = computed(() => inferenceMode.value === "cloud" && cloudAvailable.value)
  /** 图片条目列表（单图或目录扫描后的批量列表；列表整体替换，条目内部浅响应） */
  const items = shallowRef<RecognitionItem[]>([])
  /** 当前选中的条目路径 */
  const selectedPathValue = ref<string | null>(null)
  const batchRunning = ref(false)
  const stopRequested = ref(false)

  /** 批量识别目录与扫描状态 */
  const directoryPath = ref("")
  const recursive = ref(true)
  const scanning = ref(false)
  const scanError = ref("")
  const scanTruncated = ref(false)

  const roleNameMap = ref<Map<number, string>>(new Map())
  const rolesLoading = ref(false)
  const rolesError = ref<string | null>(null)

  let unsubscribeModel: (() => void) | null = null
  let unsubscribeDrag: (() => void) | null = null
  let disposed = false

  const modelReady = computed(() => modelStatus.value?.installed === true && modelStatus.value.state === "ready")
  const busy = computed(() => pendingAction.value || isRecognitionModelBusy(modelStatus.value))
  /** 当前推理方式是否就绪：云端模式始终就绪（服务端异常在识别时报错）；本地模式需本地模型就绪 */
  const ready = computed(() => (cloudMode.value ? true : modelReady.value))

  const selectedItem = computed(() => {
    const path = selectedPathValue.value
    if (!path) return null
    return items.value.find((item) => item.path === path) ?? null
  })
  const selectedPath = computed(() => selectedItem.value?.path ?? null)
  const previewUrl = computed(() => selectedItem.value?.previewUrl ?? "")
  const previewFileName = computed(() => (selectedItem.value ? selectedItem.value.relPath || fileNameOf(selectedItem.value.path) : ""))
  const result = computed(() => selectedItem.value?.result ?? null)
  const activeTarget = computed<number | "whole">(() => selectedItem.value?.activeTarget ?? 0)
  const recognizing = computed(() => selectedItem.value?.status === "loading")
  const canRecognize = computed(
    () =>
      supported &&
      ready.value &&
      !!selectedItem.value &&
      selectedItem.value.status !== "loading" &&
      !batchRunning.value &&
      !busy.value &&
      !scanning.value
  )

  /** 切换推理方式（本地 <-> 云端）：识别进行中禁止切换，避免结果口径混用 */
  const toggleInferenceMode = () => {
    if (busy.value || batchRunning.value || scanning.value || recognizing.value) {
      toast.warning("请等待当前识别任务结束后再切换推理方式")
      return
    }
    const next = cloudMode.value ? "local" : "cloud"
    if (next === "cloud" && !cloudAvailable.value) {
      toast.error("当前端暂不支持云端识别")
      return
    }
    if (next === "local" && !supported) {
      toast.error("当前端暂不支持本地推理")
      return
    }
    settings.setValue("recognition.inferenceMode", next)
    // 清空上一次识别结果，避免本地与云端结果混用；有选中图片时自动按新模式重新识别
    for (const item of items.value) {
      item.result = null
      item.error = null
      item.status = "idle"
      item.activeTarget = 0
    }
    toast.success(next === "cloud" ? "已切换到云端识别" : "已切回本地推理")
    if (selectedPath.value) void autoRecognize(selectedPath.value)
  }

  const completedCount = computed(() => items.value.filter((item) => item.status === "done" || item.status === "error").length)
  const batchProgressPercent = computed(() => {
    const total = items.value.length
    return total ? Math.round((completedCount.value / total) * 100) : 0
  })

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

  const findItem = (path: string) => items.value.find((item) => item.path === path) ?? null

  const createItem = (path: string, relPath: string): RecognitionItem =>
    shallowReactive<RecognitionItem>({
      path,
      relPath,
      previewUrl: adapter.getImagePreviewUrl(path),
      status: "idle",
      result: null,
      error: null,
      activeTarget: 0,
    })

  /** 确保当前推理方式就绪（云端模式无需本地模型；本地模式首次进入页即拖入图片时避免状态尚未拉取） */
  const ensureModelReady = async () => {
    if (cloudMode.value) return true
    if (modelReady.value) return true
    await refreshModelStatus()
    return modelReady.value
  }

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
      for (const item of items.value) {
        item.result = null
        item.error = null
        item.status = "idle"
        item.activeTarget = 0
      }
    } catch (error) {
      console.error("删除角色识别模型失败:", error)
      toast.error(messageOf(error))
      await refreshModelStatus()
    } finally {
      pendingAction.value = false
    }
  }

  /** 请求停止进行中的批量识别（在当前图片完成后生效） */
  const stopBatch = () => {
    if (batchRunning.value) stopRequested.value = true
  }

  /**
   * 识别单个条目
   * @param path 图片路径
   * @param options 识别选项
   * @param options.batch 是否为批量流程（批量中单张失败不弹 toast，避免刷屏）
   */
  const recognizeItem = async (path: string, options?: { batch?: boolean }): Promise<void> => {
    if (!supported && !cloudMode.value) return
    const batch = options?.batch === true
    const item = findItem(path)
    if (!item || item.status === "loading") return
    if (!ready.value) {
      if (!batch) toast.warning("本地模型未安装，请点击右上角「管理模型」下载并启用模型")
      return
    }
    item.status = "loading"
    item.error = null
    try {
      let output: RecognitionResult
      if (cloudMode.value) {
        if (!adapter.readImageFile || !adapter.recognizeImageFile) throw new Error("当前端暂不支持云端识别")
        const file = await adapter.readImageFile(path)
        output = await adapter.recognizeImageFile(file)
      } else {
        output = await adapter.recognizeImage(path)
      }
      if (disposed) return
      const live = findItem(path)
      if (!live) return
      live.result = output
      live.status = "done"
      live.activeTarget = output.heads.length ? 0 : "whole"
    } catch (error) {
      console.error(cloudMode.value ? "云端角色识别失败:" : "本地角色识别失败:", error)
      const live = findItem(path)
      if (live) {
        live.error = messageOf(error)
        live.status = "error"
      }
      if (!batch) toast.error(messageOf(error))
    }
  }

  /**
   * 对新置入的图片自动触发识别（模型未就绪时先刷新状态，仍未就绪给出提示）
   * @param path 图片路径
   */
  const autoRecognize = async (path: string) => {
    if (!(await ensureModelReady())) {
      toast.warning("本地模型未安装，请点击右上角「管理模型」下载并启用模型")
      return
    }
    await recognizeItem(path)
  }

  const selectImage = (path: string) => {
    if (!ALLOWED_IMAGE_EXTENSIONS.has(extensionOf(path))) {
      toast.error("仅支持 png / jpg / jpeg / webp / bmp / gif 图片")
      return
    }
    // 单图替换当前列表：先停止进行中的批量任务
    if (batchRunning.value) stopBatch()
    items.value = [createItem(path, fileNameOf(path))]
    selectedPathValue.value = path
    scanError.value = ""
    void autoRecognize(path)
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
    const imagePath = paths.find((path) => ALLOWED_IMAGE_EXTENSIONS.has(extensionOf(path)))
    if (imagePath) {
      selectImage(imagePath)
      return
    }
    // 非图片：尝试作为文件夹扫描（支持直接拖入文件夹），扫描完成后自动识别第一张
    if (scanning.value) return
    directoryPath.value = paths[0]
    scanTruncated.value = false
    scanError.value = ""
    void (async () => {
      await scanDirectory()
      if (disposed) return
      const first = items.value[0]
      if (first) void autoRecognize(first.path)
    })()
  }

  /** 扫描当前 directoryPath 下的图片 */
  const scanDirectory = async (): Promise<void> => {
    if (!supported) return
    const target = directoryPath.value.trim()
    if (!target) {
      scanError.value = "请先选择图片文件夹"
      return
    }
    if (scanning.value) return
    if (batchRunning.value) stopBatch()
    scanning.value = true
    scanError.value = ""
    try {
      const scanResult = await adapter.scanImages(target, { recursive: recursive.value })
      if (disposed) return
      directoryPath.value = scanResult.dir || target
      scanTruncated.value = scanResult.truncated
      items.value = scanResult.images.map((image) => createItem(image.path, image.relPath))
      selectedPathValue.value = items.value[0]?.path ?? null
      if (!items.value.length) {
        scanError.value = "文件夹内没有找到图片（png / jpg / jpeg / webp / bmp / gif）"
      }
    } catch (error) {
      console.error("扫描图片文件夹失败:", error)
      if (disposed) return
      scanError.value = messageOf(error)
      toast.error(scanError.value)
      items.value = []
      selectedPathValue.value = null
      scanTruncated.value = false
    } finally {
      if (!disposed) scanning.value = false
    }
  }

  /** 选择系统文件夹并立即扫描 */
  const pickImageDirectory = async () => {
    if (!supported || scanning.value) return
    try {
      const selected = await adapter.pickImageDirectory()
      if (!selected) return
      directoryPath.value = selected
      await scanDirectory()
    } catch (error) {
      console.error("选择图片文件夹失败:", error)
      toast.error(messageOf(error))
    }
  }

  /**
   * 选中条目：未识别/失败且模型就绪时立即识别
   * @param path 图片路径
   */
  const selectItem = (path: string) => {
    if (!findItem(path)) return
    selectedPathValue.value = path
    if (batchRunning.value) return
    const item = findItem(path)
    if (item && item.status !== "loading" && item.status !== "done") void autoRecognize(path)
  }

  /**
   * 识别当前选中图片（重新识别/失败重试）
   * @param path 待识别图片路径，默认当前选中项
   */
  const recognize = async (path?: string) => {
    if (batchRunning.value) return
    const target = path ?? selectedPath.value
    if (!target) {
      toast.warning("请先选择要识别的图片")
      return
    }
    if (!(await ensureModelReady())) {
      toast.warning("本地模型未安装，请点击右上角「管理模型」下载并启用模型")
      return
    }
    await recognizeItem(target)
  }

  /** 顺序识别全部图片：跳过已完成与识别中，单张失败不中断 */
  const recognizeAll = async () => {
    if (!supported || batchRunning.value || scanning.value) return
    if (!items.value.length) return
    if (cloudMode.value) {
      toast.warning("云端识别仅供试用，暂不支持文件夹批量识别，请切换到本地推理")
      return
    }
    if (!(await ensureModelReady())) {
      toast.warning("本地模型未安装，请点击右上角「管理模型」下载并启用模型")
      return
    }
    batchRunning.value = true
    stopRequested.value = false
    try {
      for (const item of [...items.value]) {
        if (stopRequested.value || disposed) break
        const live = findItem(item.path)
        if (!live || live.status === "done" || live.status === "loading") continue
        await recognizeItem(item.path, { batch: true })
      }
    } finally {
      batchRunning.value = false
      stopRequested.value = false
    }
  }

  const selectHead = (headIndex: number) => {
    const item = selectedItem.value
    if (item) item.activeTarget = headIndex
  }

  const selectTarget = (target: number | "whole") => {
    const item = selectedItem.value
    if (item) item.activeTarget = target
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
    stopRequested.value = true
    unsubscribeModel?.()
    unsubscribeModel = null
    unsubscribeDrag?.()
    unsubscribeDrag = null
  })

  return {
    adapter,
    supported,
    inferenceMode,
    cloudAvailable,
    cloudMode,
    ready,
    toggleInferenceMode,
    modelStatus,
    modelReady,
    busy,
    pendingAction,
    progressPercent,
    dragActive,
    items,
    selectedPath,
    selectedItem,
    previewFileName,
    previewUrl,
    recognizing,
    result,
    activeTarget,
    roleNameMap,
    rolesLoading,
    rolesError,
    canRecognize,
    batchRunning,
    stopRequested,
    completedCount,
    batchProgressPercent,
    directoryPath,
    recursive,
    scanning,
    scanError,
    scanTruncated,
    refreshModelStatus,
    installModel,
    cancelInstall,
    removeModel,
    pickImage,
    pickImageDirectory,
    scanDirectory,
    recognizeAll,
    recognize,
    stopBatch,
    selectItem,
    selectHead,
    selectTarget,
  }
}
