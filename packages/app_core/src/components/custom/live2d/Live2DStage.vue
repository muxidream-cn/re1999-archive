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
import { Button } from "@shadcn/ui/button"

import type { Live2DSprite, Priority as Live2DPriority } from "easy-live2d"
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
  }>(),
  { draggable: true }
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
const zoom = ref(1)
const zoomPercent = computed(() => Math.round(zoom.value * 100))
const isDragging = ref(false)

const MIN_ZOOM = 0.4
const MAX_ZOOM = 10
const ZOOM_FACTOR = 1.15
/** 超过该像素位移才视为拖动，避免点击时误移动立绘 */
const DRAG_THRESHOLD = 3

let disposed = false
let sessionSeed = 0
let app: Application | null = null
let sprite: Live2DSprite | null = null
let motionNormalPriority: Live2DPriority | null = null
let revokeAssets: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null
let cancelPendingInit: (() => void) | null = null
let modelCanvasSize = { width: 0, height: 0 }
let dragPointerId: number | null = null
let dragStartClientX = 0
let dragStartClientY = 0
let dragLastClientX = 0
let dragLastClientY = 0
let dragActive = false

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
  sprite.position.set(width / 2, height / 2)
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
  const deltaX = event.clientX - dragLastClientX
  const deltaY = event.clientY - dragLastClientY
  dragLastClientX = event.clientX
  dragLastClientY = event.clientY
  sprite.position.x += deltaX
  sprite.position.y += deltaY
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
}

/** 释放已就绪的 Pixi 实例、模型与 Blob URL */
const disposeRuntime = () => {
  resetDrag()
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

    const [{ Application }, { Config, CubismSetting, Live2DSprite, Priority }] = await Promise.all([import("pixi.js"), import("easy-live2d")])
    if (isStale()) {
      cleanupLocal()
      return
    }

    const info = createLive2DModelInfo(bundle.modelJSON, props.idleMotionGroup)
    Config.MotionGroupIdle = info.idleMotionGroup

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

    await live2dSprite.ready
    if (isStale()) {
      cleanupLocal()
      return
    }

    const canvasSize = live2dSprite.getModelCanvasSize()
    modelCanvasSize = { width: canvasSize?.width ?? 0, height: canvasSize?.height ?? 0 }

    app = localApp
    localApp = null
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

/** 销毁旧实例并按当前 props 重新加载模型 */
const restart = () => {
  sessionSeed += 1
  const session = sessionSeed
  zoom.value = 1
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

onBeforeUnmount(() => {
  disposed = true
  sessionSeed += 1
  disposeRuntime()
})
</script>

<template>
  <div class="relative h-full min-h-0 w-full overflow-hidden" @wheel="onWheel">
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
      v-if="status === 'ready'"
      class="bg-card/80 border-border/60 absolute top-0 right-0 z-10 flex items-center gap-0.5 rounded-bl-xl border border-t-0 border-r-0 p-1 shadow-[0_10px_30px_-18px_rgba(99,102,241,0.9)] backdrop-blur-xl"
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

    <div v-if="status === 'loading'" class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-950/35 backdrop-blur-sm">
      <span class="size-8 animate-spin rounded-full border-2 border-indigo-200/25 border-t-indigo-200" />
      <p class="text-sm text-slate-200/80">正在加载 {{ modelName }} 立绘…</p>
    </div>

    <div v-else-if="status === 'error'" class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 px-6 text-center">
      <CircleAlert class="size-9 text-rose-300" />
      <p class="text-sm font-medium text-rose-100">立绘加载失败</p>
      <p class="max-w-md text-xs leading-relaxed break-words text-rose-100/70">{{ errorMessage }}</p>
      <Button variant="outline" size="sm" @click="restart">
        <RefreshCcw class="size-4" />
        重新加载
      </Button>
    </div>
  </div>
</template>
