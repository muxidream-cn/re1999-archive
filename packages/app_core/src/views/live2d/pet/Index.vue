<script setup lang="ts">
import { LogOut, RotateCcw, ZoomIn, ZoomOut } from "@lucide/vue"

import {
  getLive2DAdapter,
  LIVE2D_PET_MAX_PERCENT,
  LIVE2D_PET_MIN_PERCENT,
  normalizeLive2DPetScalePercent,
  type Live2DPetSession,
} from "@app/core/adapters/live2d"
import Live2DStage from "@app/core/components/custom/live2d/Live2DStage.vue"
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@shadcn/ui/context-menu"
import { Input } from "@shadcn/ui/input"

import type { Live2DStageHandle, Live2DStageStatus } from "@app/core/utils/live2d"

const adapter = getLive2DAdapter()
const stageRef = ref<Live2DStageHandle | null>(null)
const stageReady = ref(false)
const onStageStatusChange = (next: Live2DStageStatus) => {
  stageReady.value = next === "ready"
}

/** 右侧菜单缩放档位（以默认窗口尺寸为 100%，最大放大至 10 倍） */
const PET_SCALE_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10] as const

const session = ref<Live2DPetSession | null>(null)
const sessionError = ref("")
const menuOpen = ref(false)
const scalePercent = computed(() => Math.round((session.value?.scale ?? 1) * 100))
const nextScale = computed(() => {
  const current = session.value?.scale ?? 1
  return PET_SCALE_OPTIONS.find((option) => option > current + 0.001) ?? null
})
const previousScale = computed(() => {
  const current = session.value?.scale ?? 1
  return [...PET_SCALE_OPTIONS].reverse().find((option) => option < current - 0.001) ?? null
})
const scaleResetDisabled = computed(() => Math.abs((session.value?.scale ?? 1) - 1) < 0.001)
/** 缩放百分比输入草稿（允许输入任意整数百分比微调） */
const scaleDraft = shallowRef<string | number>("")

watch(
  scalePercent,
  (percent) => {
    scaleDraft.value = String(percent)
  },
  { immediate: true }
)

/** 超过该像素位移才视为拖动窗口，避免普通点击误触发 */
const DRAG_THRESHOLD = 4
let dragPointerId: number | null = null
let dragStartX = 0
let dragStartY = 0
let unsubscribeSession: (() => void) | null = null

/** 透明区域动态穿透轮询间隔（毫秒） */
const PASSTHROUGH_POLL_INTERVAL_MS = 80
/** 当前是否已应用动态透明穿透（由前端轮询控制，不改变会话里的手动穿透开关） */
let transparentPassthrough = false
let passthroughRefreshing = false
let passthroughTimer: number | null = null

const applyTransparentPassthrough = async (next: boolean) => {
  if (transparentPassthrough === next) return
  transparentPassthrough = next
  try {
    await adapter.setDesktopPetPassthrough(next)
  } catch (error) {
    transparentPassthrough = !next
    console.error("切换桌宠透明区域穿透失败:", error)
  }
}

/** 根据全局光标是否落在模型实际绘制的像素上，动态切换窗口穿透 */
const refreshTransparentPassthrough = async () => {
  const current = session.value
  if (!current || current.clickThrough) {
    // 手动鼠标穿透由后端接管，重置本地记录避免恢复后状态不同步
    transparentPassthrough = false
    return
  }
  if (menuOpen.value || !stageReady.value) {
    await applyTransparentPassthrough(false)
    return
  }
  if (passthroughRefreshing) return
  passthroughRefreshing = true
  try {
    const relative = await adapter.getCursorWindowRelativePosition()
    const hit = relative !== null && (stageRef.value?.hitTest(relative.x * window.innerWidth, relative.y * window.innerHeight) ?? false)
    await applyTransparentPassthrough(relative !== null && !hit)
  } catch (error) {
    console.error("同步桌宠透明区域穿透失败:", error)
  } finally {
    passthroughRefreshing = false
  }
}

const resetDrag = () => {
  dragPointerId = null
}

const onPointerDown = (event: PointerEvent) => {
  if (event.button !== 0 || session.value?.locked) return
  // 仅当按下位置命中模型实际绘制的像素时才允许拖动，空白区域不响应
  if (!stageRef.value?.hitTest(event.clientX, event.clientY)) return
  dragPointerId = event.pointerId
  dragStartX = event.clientX
  dragStartY = event.clientY
}

const onPointerMove = (event: PointerEvent) => {
  if (dragPointerId !== event.pointerId || session.value?.locked) return
  if (Math.hypot(event.clientX - dragStartX, event.clientY - dragStartY) < DRAG_THRESHOLD) return
  dragPointerId = null
  void adapter.startDesktopPetDrag().catch((error) => {
    console.error("拖动桌宠窗口失败:", error)
  })
}

const onPointerEnd = (event: PointerEvent) => {
  if (dragPointerId === event.pointerId) resetDrag()
}

const loadSession = async () => {
  try {
    const current = await adapter.getDesktopPetSession()
    if (!current) {
      sessionError.value = "桌宠会话不存在，请从主界面重新设为桌宠"
      return
    }
    session.value = current
  } catch (error) {
    console.error("读取桌宠会话失败:", error)
    sessionError.value = error instanceof Error ? error.message : String(error)
  }
}

const applyAlwaysOnTop = async (checked: boolean | "indeterminate") => {
  const current = session.value
  const next = checked === true
  if (!current || current.alwaysOnTop === next) return
  try {
    await adapter.setDesktopPetAlwaysOnTop(next)
    session.value = { ...current, alwaysOnTop: next }
  } catch (error) {
    console.error("切换桌宠置顶状态失败:", error)
  }
}

const applyLocked = async (checked: boolean | "indeterminate") => {
  const current = session.value
  const next = checked === true
  if (!current || current.locked === next) return
  try {
    await adapter.setDesktopPetLocked(next)
    session.value = { ...current, locked: next }
  } catch (error) {
    console.error("切换桌宠锁定状态失败:", error)
  }
}

const applyClickThrough = async (checked: boolean | "indeterminate") => {
  const current = session.value
  const next = checked === true
  if (!current || current.clickThrough === next) return
  try {
    await adapter.setDesktopPetClickThrough(next)
    session.value = { ...current, clickThrough: next }
    menuOpen.value = false
  } catch (error) {
    console.error("切换桌宠鼠标穿透失败:", error)
  }
}

const applyMouseFollow = async (checked: boolean | "indeterminate") => {
  const current = session.value
  const next = checked === true
  if (!current || current.mouseFollow === next) return
  try {
    await adapter.setDesktopPetMouseFollow(next)
    session.value = { ...current, mouseFollow: next }
  } catch (error) {
    console.error("切换桌宠鼠标追踪失败:", error)
  }
}

const applyScale = async (scale: number) => {
  const current = session.value
  if (!current || !Number.isFinite(scale) || Math.abs(current.scale - scale) < 0.001) return
  try {
    await adapter.setDesktopPetScale(scale)
    session.value = { ...current, scale }
  } catch (error) {
    console.error("调整桌宠缩放失败:", error)
  }
}

const zoomOutPet = () => {
  if (previousScale.value) void applyScale(previousScale.value)
}

const zoomInPet = () => {
  if (nextScale.value) void applyScale(nextScale.value)
}

const resetPetScale = () => {
  void applyScale(1)
}

/** 提交输入框中的百分比微调值，非法输入回退为当前比例 */
const commitScaleDraft = async () => {
  const percent = normalizeLive2DPetScalePercent(scaleDraft.value, scalePercent.value)
  scaleDraft.value = String(percent)
  if (percent === scalePercent.value) return
  await applyScale(percent / 100)
  scaleDraft.value = String(scalePercent.value)
}

const exitPet = async () => {
  try {
    await adapter.closeDesktopPet()
  } catch (error) {
    console.error("退出桌宠失败:", error)
  }
}

onMounted(async () => {
  try {
    unsubscribeSession = await adapter.subscribeDesktopPetSession((next) => {
      if (!next) return
      session.value = next
      sessionError.value = ""
    })
  } catch (error) {
    console.error("订阅桌宠会话事件失败:", error)
  }
  await loadSession()
  passthroughTimer = window.setInterval(() => void refreshTransparentPassthrough(), PASSTHROUGH_POLL_INTERVAL_MS)
})

onBeforeUnmount(() => {
  if (passthroughTimer !== null) {
    window.clearInterval(passthroughTimer)
    passthroughTimer = null
  }
  unsubscribeSession?.()
  unsubscribeSession = null
})

watch(menuOpen, (open) => {
  if (session.value?.clickThrough) return
  if (open) void applyTransparentPassthrough(false)
  else void refreshTransparentPassthrough()
})
</script>

<template>
  <ContextMenu :open="menuOpen" :modal="false" @update:open="menuOpen = $event">
    <ContextMenuTrigger as-child>
      <div
        class="relative h-screen w-screen overflow-hidden select-none"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerEnd"
        @pointercancel="onPointerEnd"
        @lostpointercapture="resetDrag"
        @wheel.capture.prevent.stop
      >
        <Live2DStage
          v-if="session"
          ref="stageRef"
          :resource-path="session.root"
          :model-path="session.modelPath"
          :draggable="false"
          :chrome="false"
          :mouse-follow="session.mouseFollow"
          class="h-full w-full"
          :class="session.locked ? 'pointer-events-none' : ''"
          @status-change="onStageStatusChange"
        />

        <div v-else-if="sessionError" class="flex h-full w-full items-end justify-center p-3">
          <p class="rounded-full bg-slate-950/70 px-3 py-1.5 text-center text-xs text-slate-100">
            {{ sessionError }}
          </p>
        </div>

        <div v-else class="pointer-events-none flex h-full w-full items-center justify-center">
          <span class="size-6 animate-spin rounded-full border-2 border-slate-200/30 border-t-slate-200/80" />
        </div>
      </div>
    </ContextMenuTrigger>

    <ContextMenuContent class="max-w-[calc(100vw-8px)]">
      <ContextMenuGroup>
        <ContextMenuCheckboxItem :model-value="session?.alwaysOnTop ?? true" @update:model-value="applyAlwaysOnTop">
          置顶显示
        </ContextMenuCheckboxItem>
        <ContextMenuCheckboxItem :model-value="session?.locked ?? false" title="锁定后不可拖动或点击模型" @update:model-value="applyLocked">
          锁定桌宠
        </ContextMenuCheckboxItem>
        <ContextMenuCheckboxItem
          :model-value="session?.clickThrough ?? false"
          title="开启后鼠标操作将穿透桌宠窗口，可在主程序桌宠控制面板中恢复"
          @update:model-value="applyClickThrough"
        >
          鼠标穿透
        </ContextMenuCheckboxItem>
        <ContextMenuCheckboxItem
          :model-value="session?.mouseFollow ?? false"
          title="开启后桌宠的视线与头部会跟随鼠标移动；关闭后保持正前方"
          @update:model-value="applyMouseFollow"
        >
          鼠标追踪
        </ContextMenuCheckboxItem>
      </ContextMenuGroup>
      <ContextMenuSeparator />
      <ContextMenuGroup>
        <div class="flex items-center gap-1 px-2 py-1.5" title="微调缩放百分比（50–1000），回车或失焦生效" @keydown.stop @pointerdown.stop>
          <Input
            v-model="scaleDraft"
            type="number"
            inputmode="numeric"
            :min="LIVE2D_PET_MIN_PERCENT"
            :max="LIVE2D_PET_MAX_PERCENT"
            step="1"
            class="h-6 w-20 px-1 text-center font-mono text-xs"
            @keydown.enter.prevent="commitScaleDraft"
            @blur="commitScaleDraft"
          />
          <span class="text-muted-foreground font-mono text-xs">%</span>
        </div>
        <ContextMenuItem :disabled="!previousScale" @select="zoomOutPet">
          <ZoomOut class="size-4" />
          {{ previousScale ? `缩小至 ${Math.round(previousScale * 100)}%` : "缩小" }}
        </ContextMenuItem>
        <ContextMenuItem :disabled="scaleResetDisabled" @select="resetPetScale">
          <RotateCcw class="size-4" />
          重置缩放
        </ContextMenuItem>
        <ContextMenuItem :disabled="!nextScale" @select="zoomInPet">
          <ZoomIn class="size-4" />
          {{ nextScale ? `放大至 ${Math.round(nextScale * 100)}%` : "放大" }}
        </ContextMenuItem>
      </ContextMenuGroup>
      <ContextMenuSeparator />
      <ContextMenuItem @select="exitPet">
        <LogOut class="size-4" />
        退出桌宠
      </ContextMenuItem>
    </ContextMenuContent>
  </ContextMenu>
</template>
