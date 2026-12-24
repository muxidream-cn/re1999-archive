<script setup lang="ts">
import { CircleAlert, RefreshCcw, RotateCcw, ZoomIn, ZoomOut } from "@lucide/vue"

import { getLive2DAdapter } from "@app/core/adapters/live2d"
import {
  createLive2DModelInfo,
  loadCubismCore,
  loadLive2DAssetBundle,
  normalizeLive2DFilePath,
  type Live2DModelInfo,
  type Live2DStageHandle,
  type Live2DStageStatus,
} from "@app/core/utils/live2d"
import { useWindowSuspended } from "@app/core/utils/windowActivity"
import { Button } from "@shadcn/ui/button"

import type { Live2DFrameParameters, Live2DSprite, Priority as Live2DPriority } from "easy-live2d"
import type { Application } from "pixi.js"

const props = withDefaults(
  defineProps<{
    /** 用户配置的 Live2D 资源根目录 */
    resourcePath: string
    /** 模型相对目录，支持 `<role>` 与 `<repo>/<role>` 布局 */
    modelPath: string
    /** 待机动作组；不传时按模型配置自动推断 */
    idleMotionGroup?: string
    /** 是否允许拖拽立绘位置 */
    draggable?: boolean
    /** 是否显示舞台内置工具条与加载遮罩（桌宠透明窗口下关闭） */
    chrome?: boolean
    /** 是否开启鼠标追踪（视线与头部跟随鼠标移动） */
    mouseFollow?: boolean
  }>(),
  { draggable: true, chrome: true, mouseFollow: false }
)

const emit = defineEmits<{
  ready: [info: Live2DModelInfo]
  error: [message: string]
  statusChange: [status: Live2DStageStatus]
}>()

const containerRef = useTemplateRef<HTMLDivElement>("containerRef")

/** 当前视图展示的模型基础名：兼容旧 `<role>` 与新 `<repo>/<role>` 相对目录 */
const modelName = computed(
  () =>
    props.modelPath
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+|\/+$/g, "")
      .split("/")
      .pop() ?? ""
)

const status = shallowRef<Live2DStageStatus>("loading")
const errorMessage = shallowRef("")
const windowSuspended = useWindowSuspended()
const zoom = ref(1)
const zoomPercent = computed(() => Math.round(zoom.value * 100))
const isDragging = ref(false)

const MIN_ZOOM = 0.4
const MAX_ZOOM = 10
const ZOOM_FACTOR = 1.15
/**
 * 模型绘制视口缩放系数：部分模型的绘制内容会超出 model3.json 画布范围，
 * 适当缩小视图可避免头部等区域被画布边界裁剪。
 */
const STAGE_VIEW_SCALE = 0.75
/** 超过该像素位移才视为拖动，避免点击时误移动立绘 */
const DRAG_THRESHOLD = 3
/** 鼠标追踪视线缓动速度（数值越大跟随越快） */
const LOOK_SMOOTHING = 10
/** 全局光标轮询间隔（毫秒）：鼠标离开桌宠窗口后仍继续追踪 */
const CURSOR_POLL_INTERVAL_MS = 80
/** 像素命中检测的透明度阈值：低于该值视为空白区域 */
const HIT_ALPHA_THRESHOLD = 16

let disposed = false
let sessionSeed = 0
let app: Application | null = null
let sprite: Live2DSprite | null = null
let motionNormalPriority: Live2DPriority | null = null
let revokeAssets: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null
let cancelPendingInit: (() => void) | null = null
let modelCanvasSize = { width: 0, height: 0 }
/** 拖动产生的偏移（相对舞台中心），窗口尺寸变化时保留当前位置 */
let panOffsetX = 0
let panOffsetY = 0
let dragPointerId: number | null = null
let dragStartClientX = 0
let dragStartClientY = 0
let dragLastClientX = 0
let dragLastClientY = 0
let dragActive = false
/** 鼠标追踪目标与当前偏移（以舞台中心为原点，-1..1） */
let lookTargetX = 0
let lookTargetY = 0
let lookCurrentX = 0
let lookCurrentY = 0
let trackingPointer = false
let cursorPollTimer: number | null = null
let cursorPolling = false
let sampleCanvas: HTMLCanvasElement | null = null
let sampleContext: CanvasRenderingContext2D | null = null

/**
 * 同步舞台状态并通知外部
 * @param next 新状态
 * @param message 失败说明
 */
const setStatus = (next: Live2DStageStatus, message = "") => {
  status.value = next
  errorMessage.value = message
  emit("statusChange", next)
}

/** 计算当前舞台尺寸下完整展示立绘所需的基准缩放 */
const getBaseScale = () => {
  const container = containerRef.value
  if (!container || modelCanvasSize.width <= 0 || modelCanvasSize.height <= 0) return 0
  const width = Math.max(container.clientWidth, 1)
  const height = Math.max(container.clientHeight, 1)
  const padding = 24
  const availableWidth = Math.max(width - padding * 2, 1)
  const availableHeight = Math.max(height - padding * 2, 1)
  return Math.min(availableWidth / modelCanvasSize.width, availableHeight / modelCanvasSize.height)
}

/** 将当前缩放系数应用到立绘 */
const applySpriteScale = () => {
  if (!sprite) return
  const base = getBaseScale()
  if (base <= 0) return
  sprite.scale.set(base * zoom.value)
}

/** 等比完整显示并居中当前立绘 */
const fitSprite = () => {
  const container = containerRef.value
  if (!container || !app || !sprite) return
  const width = Math.max(container.clientWidth, 1)
  const height = Math.max(container.clientHeight, 1)
  app.renderer.resize(width, height)
  applySpriteScale()
  // 保留拖动偏移，窗口尺寸变化时不把立绘重置回舞台中心
  sprite.position.set(width / 2 + panOffsetX, height / 2 + panOffsetY)
}

/**
 * 设置立绘缩放系数
 * @param value 目标缩放倍数（1 为自适应完整显示）
 */
const setZoom = (value: number) => {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))
  if (Math.abs(next - zoom.value) < 0.0001) return
  zoom.value = next
  applySpriteScale()
}

const zoomIn = () => setZoom(zoom.value * ZOOM_FACTOR)
const zoomOut = () => setZoom(zoom.value / ZOOM_FACTOR)

/** 恢复自适应缩放并重新居中 */
const resetZoom = () => {
  zoom.value = 1
  panOffsetX = 0
  panOffsetY = 0
  applySpriteScale()
  const container = containerRef.value
  if (container && sprite) {
    sprite.position.set(Math.max(container.clientWidth, 1) / 2, Math.max(container.clientHeight, 1) / 2)
  }
}

/**
 * 通过鼠标滚轮缩放立绘
 * @param event 滚轮事件
 */
const onWheel = (event: WheelEvent) => {
  if (status.value !== "ready" || !sprite || event.deltaY === 0) return
  event.preventDefault()
  const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
  setZoom(zoom.value * factor)
}

/**
 * 命中检测：判断指针位置是否落在模型实际绘制的像素上
 * @param clientX 视口横坐标
 * @param clientY 视口纵坐标
 * @returns 命中模型身体返回 true，空白/透明区域返回 false
 */
const hitTest = (clientX: number, clientY: number): boolean => {
  const container = containerRef.value
  const canvas = container?.querySelector<HTMLCanvasElement>("canvas")
  if (!container || !canvas || status.value !== "ready") return false
  const rect = canvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const cssX = clientX - rect.left
  const cssY = clientY - rect.top
  if (cssX < 0 || cssY < 0 || cssX >= rect.width || cssY >= rect.height) return false
  if (!sampleCanvas) {
    sampleCanvas = document.createElement("canvas")
    sampleCanvas.width = 1
    sampleCanvas.height = 1
    sampleContext = sampleCanvas.getContext("2d", { willReadFrequently: true })
  }
  if (!sampleContext) return false
  const scaleX = canvas.width / rect.width
  const scaleY = canvas.height / rect.height
  sampleContext.clearRect(0, 0, 1, 1)
  sampleContext.drawImage(canvas, cssX * scaleX, cssY * scaleY, 1, 1, 0, 0, 1, 1)
  const alpha = sampleContext.getImageData(0, 0, 1, 1).data[3] ?? 0
  return alpha > HIT_ALPHA_THRESHOLD
}

/**
 * 根据指针位置更新鼠标追踪目标（以舞台中心为原点归一化到 -1..1）
 * @param clientX 视口横坐标
 * @param clientY 视口纵坐标
 */
const updateLookTarget = (clientX: number, clientY: number) => {
  const container = containerRef.value
  if (!container) return
  const rect = container.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const offsetX = (clientX - rect.left - rect.width / 2) / (rect.width / 2)
  const offsetY = (rect.height / 2 - (clientY - rect.top)) / (rect.height / 2)
  lookTargetX = Math.max(-1, Math.min(1, offsetX))
  lookTargetY = Math.max(-1, Math.min(1, offsetY))
}

/**
 * 根据全局屏幕坐标更新鼠标追踪目标（鼠标远离桌宠窗口后仍可继续追踪）
 * @param screenX 鼠标屏幕横坐标（逻辑像素）
 * @param screenY 鼠标屏幕纵坐标（逻辑像素）
 */
const updateLookTargetFromScreen = (screenX: number, screenY: number) => {
  const container = containerRef.value
  if (!container) return
  const rect = container.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  // 桌宠为无边框窗口，视口左上角即窗口左上角
  const centerX = window.screenX + rect.left + rect.width / 2
  const centerY = window.screenY + rect.top + rect.height / 2
  const offsetX = (screenX - centerX) / Math.max(rect.width / 2, 1)
  const offsetY = (centerY - screenY) / Math.max(rect.height / 2, 1)
  lookTargetX = Math.max(-1, Math.min(1, offsetX))
  lookTargetY = Math.max(-1, Math.min(1, offsetY))
}

/** 轮询全局鼠标位置并更新追踪目标，平台不支持或调用失败时保持现状 */
const pollCursorPosition = async () => {
  if (cursorPolling) return
  cursorPolling = true
  try {
    const cursor = await getLive2DAdapter().getScreenCursorPosition()
    if (cursor) updateLookTargetFromScreen(cursor.x, cursor.y)
  } catch (error) {
    console.error("读取全局鼠标位置失败:", error)
  } finally {
    cursorPolling = false
  }
}

/** 重置鼠标追踪目标，视线回到正前方 */
const resetLookTarget = () => {
  lookTargetX = 0
  lookTargetY = 0
}

const onWindowPointerMove = (event: PointerEvent) => {
  if (!props.mouseFollow) return
  updateLookTarget(event.clientX, event.clientY)
}

/**
 * 按需启停窗口级指针监听与全局光标轮询（鼠标追踪开启时持续跟随）
 * @param enabled 是否启用鼠标追踪
 */
const setPointerTracking = (enabled: boolean) => {
  if (enabled === trackingPointer) return
  trackingPointer = enabled
  if (enabled) {
    window.addEventListener("pointermove", onWindowPointerMove)
    void pollCursorPosition()
    cursorPollTimer = window.setInterval(() => void pollCursorPosition(), CURSOR_POLL_INTERVAL_MS)
  } else {
    window.removeEventListener("pointermove", onWindowPointerMove)
    if (cursorPollTimer !== null) {
      window.clearInterval(cursorPollTimer)
      cursorPollTimer = null
    }
    resetLookTarget()
  }
}

/**
 * 每帧把平滑后的视线偏移叠加到模型头部与眼球参数上
 * @param parameters 当前帧模型参数访问器
 * @param deltaTime 帧间隔（秒）
 */
const applyLookAt = (parameters: Live2DFrameParameters, deltaTime: number) => {
  const factor = Math.min(1, deltaTime * LOOK_SMOOTHING)
  lookCurrentX += (lookTargetX - lookCurrentX) * factor
  lookCurrentY += (lookTargetY - lookCurrentY) * factor
  if (Math.abs(lookCurrentX) < 0.001 && Math.abs(lookCurrentY) < 0.001) {
    lookCurrentX = 0
    lookCurrentY = 0
    return
  }
  parameters.addParameterValueById("ParamAngleX", lookCurrentX * 30)
  parameters.addParameterValueById("ParamAngleY", lookCurrentY * 30)
  parameters.addParameterValueById("ParamAngleZ", lookCurrentX * lookCurrentY * -30)
  parameters.addParameterValueById("ParamBodyAngleX", lookCurrentX * 10)
  parameters.addParameterValueById("ParamEyeBallX", lookCurrentX)
  parameters.addParameterValueById("ParamEyeBallY", lookCurrentY)
}

/** 重置拖动状态 */
const resetDrag = () => {
  dragPointerId = null
  dragActive = false
  isDragging.value = false
}

/**
 * 在舞台任意位置开始拖动立绘
 * - 不依赖模型 HitAreas，避免立绘顶部等未命中 HitArea 的区域无法拖动
 * @param event 指针按下事件
 */
const onPointerDown = (event: PointerEvent) => {
  if (event.pointerType === "mouse" && event.button !== 0) return
  if (!props.draggable || status.value !== "ready" || !sprite) return
  const container = containerRef.value
  if (!container) return
  dragPointerId = event.pointerId
  dragStartClientX = dragLastClientX = event.clientX
  dragStartClientY = dragLastClientY = event.clientY
  dragActive = false
  container.setPointerCapture(event.pointerId)
}

/**
 * 拖动中更新立绘位置
 * @param event 指针移动事件
 */
const onPointerMove = (event: PointerEvent) => {
  if (dragPointerId !== event.pointerId || !sprite) return
  if (!dragActive) {
    const movedX = event.clientX - dragStartClientX
    const movedY = event.clientY - dragStartClientY
    if (Math.hypot(movedX, movedY) < DRAG_THRESHOLD) return
    dragActive = true
    isDragging.value = true
  }
  updateLookTarget(event.clientX, event.clientY)
  const deltaX = event.clientX - dragLastClientX
  const deltaY = event.clientY - dragLastClientY
  dragLastClientX = event.clientX
  dragLastClientY = event.clientY
  sprite.position.x += deltaX
  sprite.position.y += deltaY
  panOffsetX += deltaX
  panOffsetY += deltaY
}

/**
 * 结束拖动并释放指针捕获
 * @param event 指针抬起 / 取消事件
 */
const onPointerEnd = (event: PointerEvent) => {
  if (dragPointerId !== event.pointerId) return
  const container = containerRef.value
  if (container?.hasPointerCapture(event.pointerId)) container.releasePointerCapture(event.pointerId)
  resetDrag()
  if (!props.mouseFollow) resetLookTarget()
}

/** 释放已就绪的 Pixi 实例、模型与 Blob URL */
const disposeRuntime = () => {
  resetDrag()
  resetLookTarget()
  lookCurrentX = 0
  lookCurrentY = 0
  resizeObserver?.disconnect()
  resizeObserver = null
  cancelPendingInit?.()
  cancelPendingInit = null
  if (sprite) {
    sprite.destroy()
    sprite = null
  }
  if (app) {
    app.destroy(true, { children: true, texture: true, textureSource: true, context: true })
    app = null
  }
  revokeAssets?.()
  revokeAssets = null
  motionNormalPriority = null
  modelCanvasSize = { width: 0, height: 0 }
}

/**
 * 初始化当前选中模型的舞台
 * @param session 当前加载会话编号，用于丢弃过期异步结果
 */
const initStage = async (session: number): Promise<void> => {
  const container = containerRef.value
  if (!container) return

  let localApp: Application | null = null
  let localSprite: Live2DSprite | null = null
  let localRevoke: (() => void) | null = null
  let localCanvas: HTMLCanvasElement | null = null

  const isStale = () => disposed || session !== sessionSeed

  const cleanupLocal = () => {
    if (localSprite) {
      localSprite.destroy()
      localSprite = null
    }
    if (localApp) {
      localApp.destroy(true, { children: true, texture: true, textureSource: true, context: true })
      localApp = null
    } else if (localCanvas) {
      localCanvas.remove()
      localCanvas = null
    }
    localRevoke?.()
    localRevoke = null
  }

  cancelPendingInit = cleanupLocal
  setStatus("loading")

  try {
    const adapter = getLive2DAdapter()
    if (!adapter.supported) throw new Error("当前平台暂不支持读取本地 Live2D 资源")
    if (!props.resourcePath.trim()) throw new Error("尚未配置 Live2D 资源文件夹路径")
    if (!props.modelPath.trim()) throw new Error("尚未选择 Live2D 模型")

    await loadCubismCore()
    if (isStale()) {
      cleanupLocal()
      return
    }

    const bundle = await loadLive2DAssetBundle(adapter, props.resourcePath, props.modelPath, isStale)
    localRevoke = bundle.revoke
    if (isStale()) {
      cleanupLocal()
      return
    }

    // Tauri 打包后的 CSP 不含 unsafe-eval，先注册 PixiJS 官方的无 eval polyfill
    await import("pixi.js/unsafe-eval")
    const [{ Application }, { Config, CubismSetting, Live2DSprite, Priority }] = await Promise.all([import("pixi.js"), import("easy-live2d")])
    if (isStale()) {
      cleanupLocal()
      return
    }

    const info = createLive2DModelInfo(bundle.modelJSON, props.idleMotionGroup)
    Config.MotionGroupIdle = info.idleMotionGroup
    Config.ViewScale = STAGE_VIEW_SCALE
    // 关闭库内置的拖拽跟随，改由组件内可控的 mouseFollow 追踪实现，避免拖动后残留追踪状态
    Config.MouseFollow = false

    const normalizedModelPath = props.modelPath
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+|\/+$/g, "")
    const modelSetting = new CubismSetting({
      modelJSON: bundle.modelJSON,
      prefixPath: `/${normalizedModelPath}/`,
    })
    modelSetting.redirectPath(({ file }) => bundle.resourceUrls.get(normalizeLive2DFilePath(file)) ?? file)

    const width = Math.max(container.clientWidth, 1)
    const height = Math.max(container.clientHeight, 1)
    const canvas = document.createElement("canvas")
    canvas.className = "block h-full w-full"
    localCanvas = canvas
    container.appendChild(canvas)

    const pixiApp = new Application()
    await pixiApp.init({
      canvas,
      width,
      height,
      backgroundAlpha: 0,
      autoDensity: true,
      resolution: Math.max(window.devicePixelRatio || 1, 1),
      antialias: true,
      // 保留绘制缓冲，供指针命中检测读取像素透明度
      preserveDrawingBuffer: true,
    })
    localApp = pixiApp
    localCanvas = null
    if (isStale()) {
      cleanupLocal()
      return
    }

    const live2dSprite = new Live2DSprite({
      modelSetting,
      // 拖动由舞台层统一处理（不限制模型 HitAreas）
      draggable: false,
    })
    localSprite = live2dSprite
    live2dSprite.anchor.set(0.5)
    pixiApp.stage.addChild(live2dSprite)
    live2dSprite.onBeforePhysics((parameters, deltaTime) => applyLookAt(parameters, deltaTime))

    await live2dSprite.ready
    if (isStale()) {
      cleanupLocal()
      return
    }

    const canvasSize = live2dSprite.getModelCanvasSize()
    modelCanvasSize = { width: canvasSize?.width ?? 0, height: canvasSize?.height ?? 0 }

    app = localApp
    localApp = null
    if (windowSuspended.value) pixiApp.ticker.stop()
    sprite = localSprite
    localSprite = null
    revokeAssets = localRevoke
    localRevoke = null
    motionNormalPriority = Priority.Normal

    resizeObserver = new ResizeObserver(() => fitSprite())
    resizeObserver.observe(container)
    fitSprite()

    setStatus("ready")
    emit("ready", info)
  } catch (error) {
    cleanupLocal()
    if (isStale()) {
      cleanupLocal()
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    console.error("Live2D 舞台初始化失败:", error)
    setStatus("error", message)
    emit("error", message)
  } finally {
    if (cancelPendingInit === cleanupLocal) cancelPendingInit = null
  }
}

/** 销毁旧实例并按当前 props 重载模型 */
const restart = () => {
  sessionSeed += 1
  const session = sessionSeed
  zoom.value = 1
  panOffsetX = 0
  panOffsetY = 0
  disposeRuntime()
  void initStage(session)
}

/**
 * 播放指定动作组
 * @param group 动作组名称
 * @param no 组内动作序号
 */
const playMotion = async (group: string, no = 0): Promise<void> => {
  if (!sprite || !motionNormalPriority) return
  await sprite.startMotion({ group, no, priority: motionNormalPriority })
}

/**
 * 切换表情
 * @param expressionId 表情名称
 */
const setExpression = (expressionId: string): void => {
  if (!sprite) return
  sprite.setExpression({ expressionId })
}

defineExpose<Live2DStageHandle>({
  playMotion,
  setExpression,
  hitTest,
})

onMounted(() => {
  disposed = false
  restart()
})

watch(
  () => [props.resourcePath, props.modelPath, props.idleMotionGroup, props.draggable] as const,
  () => {
    if (!disposed) restart()
  }
)

watch(
  () => props.mouseFollow,
  (enabled) => setPointerTracking(enabled),
  { immediate: true }
)

// 主窗口隐藏到托盘或最小化时停止 Pixi 渲染循环，恢复显示后重新启动
watch(windowSuspended, (suspended) => {
  if (!app) return
  if (suspended) app.ticker.stop()
  else app.ticker.start()
})

onBeforeUnmount(() => {
  disposed = true
  sessionSeed += 1
  setPointerTracking(false)
  disposeRuntime()
})
</script>

<template>
  <div class="relative h-full min-h-0 w-full overflow-hidden" data-swipe-ignore @wheel="onWheel">
    <div
      ref="containerRef"
      class="h-full w-full touch-none select-none"
      :class="draggable && status === 'ready' ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : ''"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerEnd"
      @pointercancel="onPointerEnd"
      @lostpointercapture="resetDrag"
    />

    <div
      v-if="status === 'ready' && chrome"
      class="bg-card/80 border-border/60 absolute top-0 right-0 z-10 flex items-center gap-0.5 rounded-bl-xl border border-t-0 border-r-0 p-1 backdrop-blur-xl"
    >
      <Button variant="ghost" size="icon-sm" aria-label="缩小立绘" title="缩小" @click="zoomOut">
        <ZoomOut class="size-3.5" />
      </Button>
      <span class="text-muted-foreground w-11 text-center font-mono text-[11px]">{{ zoomPercent }}%</span>
      <Button variant="ghost" size="icon-sm" aria-label="放大立绘" title="放大" @click="zoomIn">
        <ZoomIn class="size-3.5" />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="重置缩放与位置" title="重置缩放" @click="resetZoom">
        <RotateCcw class="size-3.5" />
      </Button>
    </div>

    <div
      v-if="status === 'loading'"
      class="absolute z-10 flex items-center justify-center"
      :class="chrome ? 'inset-0 flex-col gap-3 bg-slate-950/35 backdrop-blur-sm' : 'inset-x-0 bottom-4'"
    >
      <template v-if="chrome">
        <span class="size-8 animate-spin rounded-full border-2 border-indigo-200/25 border-t-indigo-200" />
        <p class="text-sm text-slate-200/80">正在加载 {{ modelName }} 立绘…</p>
      </template>
      <span v-else class="flex items-center gap-2 rounded-full bg-slate-950/65 px-3 py-1.5 text-xs text-slate-100 backdrop-blur-sm">
        <span class="size-3.5 animate-spin rounded-full border-2 border-slate-200/30 border-t-slate-200" />
        正在加载 {{ modelName }}…
      </span>
    </div>

    <div
      v-else-if="status === 'error'"
      class="absolute z-10 flex flex-col items-center text-center"
      :class="chrome ? 'inset-0 justify-center gap-3 px-6' : 'inset-x-3 bottom-3 gap-2 rounded-xl bg-slate-950/70 px-4 py-3 backdrop-blur-sm'"
    >
      <CircleAlert :class="chrome ? 'size-9 text-rose-300' : 'size-5 text-rose-300'" />
      <p class="text-sm font-medium text-rose-100">立绘加载失败</p>
      <p class="max-w-md text-xs leading-relaxed break-words text-rose-100/70">{{ errorMessage }}</p>
      <Button variant="outline" size="sm" @click="restart">
        <RefreshCcw class="size-4" />
        重载
      </Button>
    </div>
  </div>
</template>
