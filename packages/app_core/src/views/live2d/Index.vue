<script setup lang="ts">
import {
  Check,
  CircleAlert,
  Download,
  FolderOpen,
  Images,
  Loader,
  PawPrint,
  RefreshCcw,
  RotateCcw,
  Settings2,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "@lucide/vue"
import { toast } from "vue-sonner"

import {
  getLive2DAdapter,
  LIVE2D_PET_MAX_PERCENT,
  LIVE2D_PET_MIN_PERCENT,
  normalizeLive2DPetScalePercent,
  type Live2DPetSession,
} from "@app/core/adapters/live2d"
import Live2DStage from "@app/core/components/custom/live2d/Live2DStage.vue"
import useSettings from "@app/core/hooks/useSettings"
import { useLive2DDownloadStore } from "@app/core/stores/useLive2DDownloadStore"
import { pickDefaultLive2DModel } from "@app/core/utils/live2dSettings"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Card } from "@shadcn/ui/card"
import { Input } from "@shadcn/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@shadcn/ui/select"

import Live2DDownloadDialog from "./components/Live2DDownloadDialog.vue"

import type { Live2DModelInfo, Live2DStageHandle, Live2DStageStatus } from "@app/core/utils/live2d"

const router = useRouter()
const settings = useSettings()
const adapter = getLive2DAdapter()
const downloadStore = useLive2DDownloadStore()

const resourcePath = computed(() => settings.getValue("live2d.resourcePath") ?? "")
const adapterSupported = computed(() => adapter.supported)
const canDownloadRemote = computed(() => adapter.canDownloadRemote)
const canUseDesktopPet = computed(() => adapter.canUseDesktopPet)
const downloadDialogOpen = ref(false)
const petOpening = ref(false)
const petSession = ref<Live2DPetSession | null>(null)

const models = ref<string[]>([])
const selectedModel = ref("")
const listing = ref(false)
const listError = ref("")

const stageRef = ref<Live2DStageHandle | null>(null)
const stageStatus = ref<Live2DStageStatus>("loading")
const stageInfo = ref<Live2DModelInfo | null>(null)
const stageError = ref("")
const activeMotion = ref("")
const activeExpression = ref("")

let listSeed = 0
let unsubscribePetSession: (() => void) | null = null

const MOTION_LABELS: Record<string, string> = {
  b_idle: "待机",
  b_diantou: "点头",
  b_ditou: "低头",
  b_liaofa: "撩发",
  b_yangtou: "仰头",
  b_yaotou: "摇头",
  t_bizui: "嘟嘴",
  t_chijing: "吃惊",
  t_chijing_bizui: "吃惊·嘟嘴",
  t_haixiu: "害羞",
  t_haixiu_bizui: "害羞·嘟嘴",
  t_idle: "面部待机",
  t_kaixin: "开心",
  t_kaixin_bizui: "开心·嘟嘴",
  t_nanguo: "难过",
  t_nanguo_bizui: "难过·嘟嘴",
  t_shengqi: "生气",
  t_shengqi_bizui: "生气·嘟嘴",
}

const EXPRESSION_LABELS: Record<string, string> = {
  e_idle: "默认",
  e_kaixin: "开心",
  e_shengqi: "生气",
  e_nanguo: "难过",
  e_chijing: "吃惊",
  e_haixiu: "害羞",
}

const formatMotionLabel = (group: string) => MOTION_LABELS[group] ?? group
const formatExpressionLabel = (id: string) => EXPRESSION_LABELS[id] ?? id

const motionOptions = computed(() => stageInfo.value?.motions ?? [])
const expressionOptions = computed(() => stageInfo.value?.expressions ?? [])
const controlsDisabled = computed(() => stageStatus.value !== "ready" || !stageInfo.value || !selectedModel.value)

const normalizeRoot = (value: string) => value.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()

/**
 * 将 `<repo>/<role>` 或旧 `<role>` 相对目录拆分为仓库名与角色名展示
 * @param model 模型相对目录标识
 */
const splitModelPath = (model: string) => {
  const normalized = model.replace(/\\/g, "/")
  const index = normalized.lastIndexOf("/")
  return index < 0 ? { repo: "", role: normalized } : { repo: normalized.slice(0, index), role: normalized.slice(index + 1) }
}

const statusText = computed(() => {
  if (!adapterSupported.value) return "平台不支持"
  if (!resourcePath.value.trim()) return "未配置目录"
  if (listing.value) return "扫描目录中"
  if (listError.value) return "目录不可用"
  if (!selectedModel.value) return "未选择模型"
  if (stageStatus.value === "loading") return "加载立绘中"
  if (stageStatus.value === "error") return "加载失败"
  return ""
})

const statusVariant = computed<"default" | "secondary" | "destructive" | "outline">(() => {
  if (stageStatus.value === "error" || listError.value) return "destructive"
  if (stageStatus.value === "ready" && selectedModel.value) return "default"
  return "secondary"
})

const goToSettings = () => {
  void router.push({ path: "/settings", query: { section: "live2d" } })
}

const downloadButtonHint = computed(() => {
  if (!adapterSupported.value || !canDownloadRemote.value) return "当前平台暂不支持下载远程 Live2D 模型"
  if (listing.value) return "正在扫描本地模型，请稍候"
  if (!resourcePath.value.trim()) return "打开下载弹窗并配置下载路径"
  return "从 GitHub 选择并下载 Live2D 模型"
})

const openDownloadDialog = () => {
  if (!adapterSupported.value || !canDownloadRemote.value) return
  if (listing.value) return
  downloadDialogOpen.value = true
}

const petButtonDisabled = computed(
  () =>
    !adapterSupported.value ||
    !canUseDesktopPet.value ||
    listing.value ||
    !resourcePath.value.trim() ||
    !selectedModel.value ||
    stageStatus.value !== "ready"
)

const petButtonHint = computed(() => {
  if (!adapterSupported.value || !canUseDesktopPet.value) return "当前平台暂不支持将模型设为桌宠"
  if (listing.value) return "正在扫描本地模型，请稍候"
  if (!resourcePath.value.trim()) return "请先配置 Live2D 资源文件夹"
  if (!selectedModel.value) return "请先选择 Live2D 模型"
  if (stageStatus.value === "loading") return "模型加载中，请稍候"
  if (stageStatus.value === "error") return "模型加载失败，无法设为桌宠"
  return "将当前模型设为透明桌面宠物窗口"
})

const handleOpenDesktopPet = async () => {
  if (petButtonDisabled.value || petOpening.value) return
  petOpening.value = true
  try {
    petSession.value = await adapter.openDesktopPet(resourcePath.value.trim(), selectedModel.value)
    // “设为桌宠”与设置中的“桌宠模式”是同一状态，打开后同步开启
    settings.setValue("live2d.petMode", true)
  } catch (error) {
    console.error("设置 Live2D 桌宠失败:", error)
    toast.error(error instanceof Error ? error.message : "设置桌宠失败")
  } finally {
    petOpening.value = false
  }
}

/** 主程序桌宠控制区使用的缩放档位（与桌宠右键菜单保持一致，最大放大至 10 倍） */
const PET_SCALE_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10] as const

const petScalePercent = computed(() => Math.round((petSession.value?.scale ?? 1) * 100))
const previousPetScale = computed(() => {
  const current = petSession.value?.scale ?? 1
  return [...PET_SCALE_OPTIONS].reverse().find((option) => option < current - 0.001) ?? null
})
const nextPetScale = computed(() => {
  const current = petSession.value?.scale ?? 1
  return PET_SCALE_OPTIONS.find((option) => option > current + 0.001) ?? null
})
const petScaleResetDisabled = computed(() => Math.abs((petSession.value?.scale ?? 1) - 1) < 0.001)
/** 缩放百分比输入草稿（允许输入任意整数百分比微调） */
const petScaleDraft = shallowRef<string | number>("")

watch(
  petScalePercent,
  (percent) => {
    petScaleDraft.value = String(percent)
  },
  { immediate: true }
)

const petErrorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

const updatePetSession = async (patch: Partial<Live2DPetSession>, action: () => Promise<void>, fallback: string) => {
  const current = petSession.value
  if (!current) return
  try {
    await action()
    petSession.value = { ...current, ...patch }
  } catch (error) {
    console.error(`${fallback}:`, error)
    toast.error(petErrorMessage(error, fallback))
  }
}

const togglePetAlwaysOnTop = () => {
  const current = petSession.value
  if (!current) return
  const next = !current.alwaysOnTop
  return updatePetSession({ alwaysOnTop: next }, () => adapter.setDesktopPetAlwaysOnTop(next), "切换桌宠置顶失败")
}

const togglePetLocked = () => {
  const current = petSession.value
  if (!current) return
  const next = !current.locked
  return updatePetSession({ locked: next }, () => adapter.setDesktopPetLocked(next), "切换桌宠锁定失败")
}

const togglePetClickThrough = () => {
  const current = petSession.value
  if (!current) return
  const next = !current.clickThrough
  return updatePetSession({ clickThrough: next }, () => adapter.setDesktopPetClickThrough(next), "切换桌宠鼠标穿透失败")
}

const togglePetMouseFollow = () => {
  const current = petSession.value
  if (!current) return
  const next = !current.mouseFollow
  return updatePetSession({ mouseFollow: next }, () => adapter.setDesktopPetMouseFollow(next), "切换桌宠鼠标追踪失败")
}

const applyPetScale = (scale: number) => {
  const current = petSession.value
  if (!current || Math.abs(current.scale - scale) < 0.001) return
  return updatePetSession({ scale }, () => adapter.setDesktopPetScale(scale), "调整桌宠缩放失败")
}

const zoomOutPet = () => {
  if (previousPetScale.value) return applyPetScale(previousPetScale.value)
}

const zoomInPet = () => {
  if (nextPetScale.value) return applyPetScale(nextPetScale.value)
}

const resetPetScale = () => applyPetScale(1)

/** 提交输入框中的百分比微调值，非法输入回退为当前比例 */
const commitPetScaleDraft = async () => {
  const percent = normalizeLive2DPetScalePercent(petScaleDraft.value, petScalePercent.value)
  petScaleDraft.value = String(percent)
  if (percent === petScalePercent.value) return
  await applyPetScale(percent / 100)
  petScaleDraft.value = String(petScalePercent.value)
}

const closePet = async () => {
  try {
    await adapter.closeDesktopPet()
    // 退出桌宠与设置中的“桌宠模式”是同一状态，退出后同步关闭
    settings.setValue("live2d.petMode", false)
    petSession.value = null
  } catch (error) {
    console.error("退出桌宠失败:", error)
    toast.error(petErrorMessage(error, "退出桌宠失败"))
  }
}

const subscribePetSession = async () => {
  if (!canUseDesktopPet.value) return
  try {
    unsubscribePetSession = await adapter.subscribeDesktopPetSession((next) => {
      petSession.value = next
    })
  } catch (error) {
    console.error("订阅桌宠会话事件失败:", error)
  }
  try {
    petSession.value = await adapter.getDesktopPetSession()
  } catch (error) {
    console.error("读取桌宠会话失败:", error)
  }
}

/**
 * 扫描资源目录下的模型，优先选择指定模型，其次跟随设置中的默认桌宠模型
 * @param preferredModel 下载完成后需要优先选中的模型相对目录标识
 */
const loadModels = async (preferredModel?: string) => {
  listSeed += 1
  const seed = listSeed
  const root = resourcePath.value.trim()
  stageInfo.value = null
  stageError.value = ""
  if (!root) {
    models.value = []
    selectedModel.value = ""
    listError.value = ""
    return
  }
  if (!adapter.supported) {
    models.value = []
    selectedModel.value = ""
    listError.value = "当前平台暂不支持读取本地 Live2D 资源目录"
    return
  }
  listing.value = true
  listError.value = ""
  try {
    const result = await adapter.listModels(root)
    if (seed !== listSeed) return
    models.value = result
    if (!result.length) {
      selectedModel.value = ""
      listError.value = "该目录下未发现符合格式的模型文件夹（例如 repo/role/role.model3.json 或 role/role.model3.json）"
      return
    }
    if (preferredModel && result.includes(preferredModel)) {
      selectedModel.value = preferredModel
    } else if (!result.includes(selectedModel.value)) {
      selectedModel.value = pickDefaultLive2DModel(result, settings.getValue("live2d.defaultPetModel"))
    }
  } catch (error) {
    if (seed !== listSeed) return
    models.value = []
    selectedModel.value = ""
    listError.value = error instanceof Error ? error.message : String(error)
    console.error("扫描 Live2D 模型失败:", error)
  } finally {
    if (seed === listSeed) listing.value = false
  }
}

const onStageStatusChange = (next: Live2DStageStatus) => {
  stageStatus.value = next
  if (next === "loading") {
    stageInfo.value = null
    stageError.value = ""
  }
}

const onStageReady = (info: Live2DModelInfo) => {
  stageInfo.value = info
  stageError.value = ""
}

const onStageError = (message: string) => {
  stageError.value = message
}

const handlePlayMotion = async (group: string) => {
  if (controlsDisabled.value) return
  try {
    await stageRef.value?.playMotion(group)
    activeMotion.value = group
  } catch (error) {
    console.error("播放 Live2D 动作失败:", error)
    toast.error(error instanceof Error ? error.message : "播放动作失败")
  }
}

const handleSetExpression = (expressionId: string) => {
  if (controlsDisabled.value) return
  try {
    stageRef.value?.setExpression(expressionId)
    activeExpression.value = expressionId
  } catch (error) {
    console.error("切换 Live2D 表情失败:", error)
    toast.error(error instanceof Error ? error.message : "切换表情失败")
  }
}

watch(resourcePath, () => {
  if (typeof window !== "undefined") void loadModels()
})

watch(
  () => downloadStore.lastCompleted,
  (event) => {
    if (!event) return
    const root = resourcePath.value.trim()
    if (!root || normalizeRoot(root) !== normalizeRoot(event.root)) return
    void loadModels(event.modelPath)
  }
)

watch(selectedModel, () => {
  activeMotion.value = ""
  activeExpression.value = ""
  stageInfo.value = null
  stageError.value = ""
})

onMounted(() => {
  void loadModels()
  void subscribePetSession()
})

onBeforeUnmount(() => {
  unsubscribePetSession?.()
  unsubscribePetSession = null
})
</script>

<template>
  <div class="h-full min-h-0 w-full max-w-full min-w-0 overflow-x-hidden overflow-y-auto">
    <div class="flex w-full min-w-0 flex-col gap-3 p-1 pb-4">
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b pb-2">
        <div class="flex min-w-0 flex-wrap items-center gap-2 text-left">
          <span class="text-muted-foreground text-xs">当前模型</span>
          <Select v-model="selectedModel" :disabled="listing || !models.length">
            <SelectTrigger class="h-8 w-52" aria-label="选择 Live2D 模型">
              <SelectValue placeholder="未发现模型" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="model in models" :key="model" :value="model">
                <span class="flex items-center gap-1.5 font-mono">
                  <span v-if="splitModelPath(model).repo" class="text-muted-foreground text-[10px]"> {{ splitModelPath(model).repo }}/ </span>
                  <span>{{ splitModelPath(model).role }}</span>
                </span>
              </SelectItem>
            </SelectContent>
          </Select>
          <span class="text-muted-foreground font-mono text-[11px]">{{ models.length }} 个模型</span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Badge v-if="statusText" :variant="statusVariant" class="h-6 px-2.5">
            <Loader v-if="(listing || (stageStatus === 'loading' && selectedModel)) && statusVariant !== 'destructive'" class="size-3 animate-spin" />
            <Check v-else-if="statusVariant === 'default'" class="size-3" />
            <CircleAlert v-else-if="statusVariant === 'destructive'" class="size-3" />
            {{ statusText }}
          </Badge>
          <Button size="sm" :disabled="listing || !adapterSupported || !canDownloadRemote" :title="downloadButtonHint" @click="openDownloadDialog">
            <Download class="size-3.5" />
            下载模型
          </Button>
          <Button variant="outline" size="sm" :disabled="listing || !adapterSupported || !resourcePath.trim()" @click="loadModels()">
            <RefreshCcw class="size-3.5" :class="{ 'animate-spin': listing }" />
            重新扫描
          </Button>
          <Button variant="outline" size="sm" :disabled="petButtonDisabled || petOpening" :title="petButtonHint" @click="handleOpenDesktopPet">
            <PawPrint class="size-3.5" />
            {{ petOpening ? "正在打开…" : "设为桌宠" }}
          </Button>
        </div>
      </div>

      <Card
        v-if="petSession"
        class="ring-border/50 bg-card/75 flex shrink-0 flex-row items-center justify-between gap-2 border-0 px-3 py-2 ring-1 backdrop-blur-xl"
      >
        <div class="mr-auto flex items-center justify-between gap-2 text-sm font-medium">
          <PawPrint class="text-primary size-4" />
          桌宠控制
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <Button size="sm" :variant="petSession.alwaysOnTop ? 'default' : 'outline'" title="切换桌宠窗口是否始终置顶" @click="togglePetAlwaysOnTop">
            {{ petSession.alwaysOnTop ? "已置顶" : "置顶显示" }}
          </Button>
          <div class="flex items-center gap-1">
            <Button variant="outline" size="icon-sm" title="缩小桌宠" :disabled="!previousPetScale" @click="zoomOutPet">
              <ZoomOut class="size-3.5" />
            </Button>
            <div class="flex items-center gap-0.5" title="微调桌宠缩放百分比（50–1000），回车或失焦生效">
              <Input
                v-model="petScaleDraft"
                type="number"
                inputmode="numeric"
                :min="LIVE2D_PET_MIN_PERCENT"
                :max="LIVE2D_PET_MAX_PERCENT"
                step="1"
                aria-label="桌宠缩放百分比"
                class="h-7 w-18 px-1 text-center font-mono text-xs"
                @keydown.enter.prevent="commitPetScaleDraft"
                @blur="commitPetScaleDraft"
              />
              <span class="text-muted-foreground font-mono text-xs">%</span>
            </div>
            <Button variant="outline" size="icon-sm" title="放大桌宠" :disabled="!nextPetScale" @click="zoomInPet">
              <ZoomIn class="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" title="重置桌宠缩放为 100%" :disabled="petScaleResetDisabled" @click="resetPetScale">
              <RotateCcw class="size-3.5" />
            </Button>
          </div>
          <Button size="sm" :variant="petSession.locked ? 'default' : 'outline'" title="锁定后不可拖动或点击模型" @click="togglePetLocked">
            {{ petSession.locked ? "已锁定" : "锁定桌宠" }}
          </Button>
          <Button
            size="sm"
            :variant="petSession.clickThrough ? 'default' : 'outline'"
            title="开启后鼠标操作穿透桌宠窗口，可在此处恢复鼠标交互"
            @click="togglePetClickThrough"
          >
            {{ petSession.clickThrough ? "已穿透" : "鼠标穿透" }}
          </Button>
          <Button
            size="sm"
            :variant="petSession.mouseFollow ? 'default' : 'outline'"
            title="开启后桌宠的视线与头部会跟随鼠标移动；关闭后保持正前方"
            @click="togglePetMouseFollow"
          >
            {{ petSession.mouseFollow ? "已追踪鼠标" : "鼠标追踪" }}
          </Button>
          <Button variant="outline" size="sm" title="关闭桌宠窗口" @click="closePet">
            <X class="size-3.5" />
            退出桌宠
          </Button>
        </div>
      </Card>

      <Card v-if="!adapterSupported" class="border-border/60 from-card/80 to-muted/40 bg-gradient-to-br p-8 text-center backdrop-blur-xl">
        <div class="mx-auto flex max-w-md flex-col items-center gap-3">
          <div class="bg-destructive/10 text-destructive flex size-12 items-center justify-center rounded-2xl">
            <CircleAlert class="size-6" />
          </div>
          <p class="text-sm font-medium">当前平台暂不支持读取本地 Live2D 资源目录</p>
          <p class="text-muted-foreground text-xs leading-relaxed">
            本次仅开放 Windows 桌面的本地资源读取能力，Web 与 Android 端的资源适配将在后续版本补齐。
          </p>
        </div>
      </Card>

      <Card v-else-if="!resourcePath.trim()" class="border-border/60 from-card/80 to-muted/40 bg-gradient-to-br p-8 text-center backdrop-blur-xl">
        <div class="mx-auto flex max-w-lg flex-col items-center gap-3">
          <div class="bg-primary/15 text-primary flex size-12 items-center justify-center rounded-2xl">
            <FolderOpen class="size-6" />
          </div>
          <p class="text-sm font-medium">请先配置 Live2D 资源文件夹</p>
          <p class="text-muted-foreground text-xs leading-relaxed">
            Live2D 模型文件不随应用分发，请在设置中选择自行下载的资源根目录。目录结构与示例项目保持一致，例如
            <code class="bg-muted rounded px-1 py-0.5 font-mono text-[11px]">300301_hujisheng/300301_hujisheng.model3.json</code>。
          </p>
          <Button size="sm" @click="goToSettings">
            <Settings2 class="size-3.5" />
            前往设置
          </Button>
        </div>
      </Card>

      <Card v-else-if="listError" class="border-destructive/30 bg-destructive/5 p-8 text-center backdrop-blur-xl">
        <div class="mx-auto flex max-w-lg flex-col items-center gap-3">
          <div class="bg-destructive/15 text-destructive flex size-12 items-center justify-center rounded-2xl">
            <CircleAlert class="size-6" />
          </div>
          <p class="text-sm font-medium">无法从资源目录加载模型</p>
          <p class="text-destructive/80 max-w-md text-xs leading-relaxed break-words">{{ listError }}</p>
          <div class="flex items-center gap-2">
            <Button variant="outline" size="sm" @click="loadModels()">
              <RefreshCcw class="size-3.5" />
              重新扫描
            </Button>
            <Button size="sm" @click="goToSettings">
              <Settings2 class="size-3.5" />
              更换目录
            </Button>
          </div>
        </div>
      </Card>

      <div v-else class="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
        <Card
          class="ring-border/50 relative flex h-[min(72vh,620px)] min-h-[420px] flex-col overflow-hidden border-0 p-0 shadow-[0_18px_60px_-32px_rgba(99,102,241,0.65)] ring-1 lg:h-[calc(100vh-var(--header-height)-var(--status-bar-height)-12rem)] lg:min-h-[560px]"
        >
          <div
            class="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_15%,color-mix(in_srgb,var(--color-primary)_22%,transparent),transparent_52%),radial-gradient(circle_at_82%_78%,rgba(14,165,233,0.16),transparent_46%),linear-gradient(160deg,rgba(15,23,42,0.88),rgba(30,41,59,0.55))]"
          />
          <div class="relative min-h-0 flex-1 overflow-hidden">
            <Live2DStage
              v-if="selectedModel"
              ref="stageRef"
              :resource-path="resourcePath"
              :model-path="selectedModel"
              @status-change="onStageStatusChange"
              @ready="onStageReady"
              @error="onStageError"
            />
            <div v-if="listing" class="bg-background/40 absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 backdrop-blur-sm">
              <Loader class="size-5 animate-spin" />
              <span class="text-muted-foreground text-xs">正在扫描资源目录…</span>
            </div>
            <div v-if="stageError" class="sr-only" aria-live="polite">{{ stageError }}</div>
          </div>
        </Card>

        <div class="flex min-w-0 flex-col gap-3">
          <Card class="ring-border/50 bg-card/75 flex min-h-0 flex-col gap-3 border-0 p-4 ring-1 backdrop-blur-xl">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 text-sm font-medium">
                <Sparkles class="text-primary size-4" />
                动作
              </div>
              <Badge variant="outline" class="text-muted-foreground">{{ motionOptions.length }}</Badge>
            </div>
            <div v-if="motionOptions.length" class="grid max-h-80 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
              <Button
                v-for="group in motionOptions"
                :key="group"
                :variant="activeMotion === group ? 'default' : 'outline'"
                size="sm"
                class="justify-start overflow-hidden"
                :title="group"
                :disabled="controlsDisabled"
                @click="handlePlayMotion(group)"
              >
                <Check v-if="activeMotion === group" class="size-3 shrink-0" />
                <span class="truncate">{{ formatMotionLabel(group) }}</span>
              </Button>
            </div>
            <p v-else class="text-muted-foreground text-xs leading-relaxed">模型就绪后将在此展示可播放的动作组。</p>
          </Card>

          <Card class="ring-border/50 bg-card/75 flex min-h-0 flex-col gap-3 border-0 p-4 ring-1 backdrop-blur-xl">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 text-sm font-medium">
                <Images class="text-primary size-4" />
                表情
              </div>
              <Badge variant="outline" class="text-muted-foreground">{{ expressionOptions.length }}</Badge>
            </div>
            <div v-if="expressionOptions.length" class="grid max-h-72 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
              <Button
                v-for="expressionId in expressionOptions"
                :key="expressionId"
                :variant="activeExpression === expressionId ? 'default' : 'outline'"
                size="sm"
                class="justify-start overflow-hidden"
                :title="expressionId"
                :disabled="controlsDisabled"
                @click="handleSetExpression(expressionId)"
              >
                <Check v-if="activeExpression === expressionId" class="size-3 shrink-0" />
                <span class="truncate">{{ formatExpressionLabel(expressionId) }}</span>
              </Button>
            </div>
            <p v-else class="text-muted-foreground text-xs leading-relaxed">模型就绪后将在此展示可切换的表情。</p>
          </Card>

          <div class="text-muted-foreground px-1 text-left text-[11px] leading-relaxed">
            提示：300301_hujisheng 没有可点击区域（HitAreas），以动作播放与表情切换为主。
          </div>
        </div>
      </div>
    </div>

    <Live2DDownloadDialog v-model:open="downloadDialogOpen" :resource-path="resourcePath" :installed-models="models" @deleted="loadModels()" />
  </div>
</template>
