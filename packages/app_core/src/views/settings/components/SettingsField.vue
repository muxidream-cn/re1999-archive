<script setup lang="ts">
import { FolderOpen, FolderSymlink, Loader, RotateCcw } from "@lucide/vue"
import { toast } from "vue-sonner"

import { getLive2DAdapter } from "@app/core/adapters/live2d"
import { getRecognitionAdapter, resolveRecognitionCapabilities } from "@app/core/adapters/recognition"
import { getUpdater } from "@app/core/adapters/updater"
import useDevice from "@app/core/hooks/useDevice"
import useSettings from "@app/core/hooks/useSettings"
import { resetLive2DResourcePath } from "@app/core/utils/live2dSettings"
import { resetRecognitionResourcePath } from "@app/core/utils/recognitionSettings"
import SettingsSelectField from "@app/core/views/settings/components/SettingsSelectField.vue"
import { settingMeta, type SettingApplyMode, type SettingKey } from "@app/core/views/settings/schema"
import { applyFieldChange, type SettingsFieldConfig } from "@app/core/views/settings/types"
import { Button } from "@shadcn/ui/button"
import { Input } from "@shadcn/ui/input"
import { Label } from "@shadcn/ui/label"
import { Slider } from "@shadcn/ui/slider"
import { Switch } from "@shadcn/ui/switch"

const props = defineProps<{
  field: SettingsFieldConfig
}>()

const { isTauri, isDesktop } = useDevice()
const settings = useSettings()

/** 非 action 字段一定绑定 Schema 的 key，action 字段不对应任何设置项 */
const settingKey = computed<SettingKey | null>(() => (props.field.type === "action" ? null : (props.field.key as SettingKey)))

/** 当前值：有 valueSource 时直接读写数据源，否则走设置存储（默认值来自 Schema） */
const value = computed({
  get: () => {
    if (props.field.valueSource) return props.field.valueSource.get()
    return settingKey.value ? settings.getValue(settingKey.value) : undefined
  },
  set: (newValue: any) => {
    if (props.field.valueSource) props.field.valueSource.set(newValue)
    else if (settingKey.value) settings.setValue(settingKey.value, newValue)
    // 统一保留联动调用；副作用（CSS 变量等）已由 Schema 的 applyValue 承担，此处通常为空操作
    applyFieldChange(props.field, newValue)
  },
})

/** 生效方式：live 立即生效 / reload 需刷新 / restart 需重启 */
const applyMode = computed<SettingApplyMode | null>(() => (settingKey.value ? settingMeta(settingKey.value).apply : null))

/** 非立即生效时的提示文案 */
const applyHint = computed(() => {
  if (applyMode.value === "reload") return "修改后需刷新页面"
  if (applyMode.value === "restart") return "修改后需重启应用"
  return ""
})

/** 重启能力只在桌面端可用（安卓由系统安装器接管，web 端没有该能力） */
const canRestart = computed(() => applyMode.value === "restart" && isTauri.value && isDesktop.value)

/** path 控件对应模块：角色识别或 Live2D（默认 Live2D，保持原有行为） */
const pathTarget = computed<"live2d" | "recognition">(() => (props.field.type === "path" ? (props.field.target ?? "live2d") : "live2d"))

/** path 控件的模块文案 */
const pathText = computed(() => {
  const label = pathTarget.value === "recognition" ? "角色识别资源文件夹" : "Live2D 资源文件夹"
  return {
    label,
    pickSuccess: `已选择${label}`,
    pickFailed: `选择${label}失败`,
    openEmpty: `请先选择或输入${label}路径`,
    openFailed: `打开${label}失败`,
    resetUnsupported: pathTarget.value === "recognition" ? "当前平台暂不支持默认角色识别资源文件夹" : "当前平台暂不支持默认 Live2D 存储路径",
  }
})

/** 当前 path 字段对应的适配器（Live2D 与角色识别共享路径选择/打开/默认路径能力） */
const pathAdapter = computed(() => (pathTarget.value === "recognition" ? getRecognitionAdapter() : getLive2DAdapter()))

/** 当前平台是否支持选择本地资源文件夹（角色识别按能力判断，Live2D 按适配器支持状态判断） */
const pathSupported = computed(() => {
  if (pathTarget.value === "recognition") {
    const capabilities = resolveRecognitionCapabilities(getRecognitionAdapter())
    return capabilities.canManageLocalModel && capabilities.canChangeResourceFolder
  }
  return getLive2DAdapter().supported
})

/** 正在打开文件夹选择器 */
const pickingDirectory = ref(false)

/** path 字段在不支持选择文件夹的平台上的提示 */
const fieldHint = computed(() => {
  if (props.field.type !== "path" || pathSupported.value) return ""
  return "当前平台暂不支持选择本地文件夹"
})

/** 选择本地资源文件夹并写回设置 */
const pickResourceDirectory = async () => {
  const adapter = pathAdapter.value
  if (!adapter.supported) {
    toast.error("当前平台暂不支持选择本地文件夹")
    return
  }
  pickingDirectory.value = true
  try {
    const directory = await adapter.pickDirectory()
    if (!directory) return
    value.value = directory
    toast.success(pathText.value.pickSuccess)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : pathText.value.pickFailed)
  } finally {
    pickingDirectory.value = false
  }
}

/** 正在系统文件管理器中打开资源文件夹 */
const openingFolder = ref(false)

/** 当前 path 字段是否已填写可打开的路径 */
const canOpenFolder = computed(() => typeof value.value === "string" && value.value.trim().length > 0)

/** 在系统文件管理器中打开当前资源文件夹 */
const openResourceFolder = async () => {
  const root = typeof value.value === "string" ? value.value.trim() : ""
  if (!root) {
    toast.error(pathText.value.openEmpty)
    return
  }
  const adapter = pathAdapter.value
  if (!adapter.supported) {
    toast.error("当前平台暂不支持打开本地文件夹")
    return
  }
  openingFolder.value = true
  try {
    await adapter.openResourceFolder(root)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : pathText.value.openFailed)
  } finally {
    openingFolder.value = false
  }
}

/** 正在重置为默认路径 */
const resettingPath = ref(false)

/** 将资源路径重置为程序默认存储目录并写回设置 */
const resetResourcePath = async () => {
  resettingPath.value = true
  try {
    const path = pathTarget.value === "recognition" ? await resetRecognitionResourcePath() : await resetLive2DResourcePath()
    applyFieldChange(props.field, path)
    toast.success("已重置为默认存储路径")
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "重置默认路径失败")
  } finally {
    resettingPath.value = false
  }
}

const restarting = ref(false)

/** 调用平台适配器重启应用 */
const restartApp = async () => {
  const updater = getUpdater()
  if (!updater) {
    toast.error("当前平台不支持重启")
    return
  }
  restarting.value = true
  try {
    await updater.relaunch()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "重启失败，请手动重启应用")
  } finally {
    restarting.value = false
  }
}

const isBoolean = (field: SettingsFieldConfig): field is Extract<SettingsFieldConfig, { type: "switch" }> => field.type === "switch"

/** action 按钮的禁用态：函数形式在渲染期求值，可跟随主题等响应式状态变化 */
const actionDisabled = computed(() => {
  const field = props.field
  if (field.type !== "action") return false
  return typeof field.disabled === "function" ? field.disabled() : !!field.disabled
})

/** 仅在 action 按钮被禁用时展示的提示文案 */
const actionHint = computed(() => (props.field.type === "action" && actionDisabled.value ? props.field.disabledHint : undefined))

/** color 字段：传给原生取色器的合法 hex；文本框输入中间态的非法值回退为白色，避免取色器跳黑 */
const colorValue = computed(() => {
  const raw = typeof value.value === "string" ? value.value : ""
  return /^#[\da-fA-F]{6}$/.test(raw) ? raw : "#ffffff"
})

/**
 * 原生取色器选色
 * @param event input 事件
 */
const onColorInput = (event: Event) => {
  value.value = (event.target as HTMLInputElement).value
}

/**
 * hex 文本框输入（允许不完整输入，非法值由颜色应用函数忽略）
 * @param raw 文本框当前值
 */
const onColorTextChange = (raw: string | number | undefined) => {
  value.value = String(raw ?? "")
}

/**
 * Slider 以数组形式维护多滑块值，这里只取单值
 * @param v 滑块值数组（可能为 undefined）
 */
const onSliderChange = (v: number[] | undefined) => {
  if (v?.length) value.value = v[0]
}
</script>

<template>
  <SettingsSelectField
    v-if="field.type === 'select'"
    v-model="value"
    :label="field.label"
    :description="field.description"
    :options="field.options"
    :disabled="field.disabled"
  />
  <div v-else class="flex items-center justify-between gap-6" :class="field.type === 'path' ? 'py-4' : 'py-4 first:pt-0 last:pb-0'">
    <!-- 左侧：标题与状态提示；description 仅作为悬浮说明，不占用版面 -->
    <div class="flex min-w-0 flex-1 flex-col gap-1 text-left">
      <Label class="w-40 shrink-0 text-sm sm:w-56" :title="field.description">{{ field.label }}</Label>
      <p
        v-if="field.type === 'path'"
        class="text-muted-foreground cursor-text font-mono text-xs break-all select-text"
        :title="typeof value === 'string' ? value : undefined"
      >
        {{ typeof value === "string" && value ? value : "未设置" }}
      </p>
      <p v-if="applyHint || actionHint || fieldHint" class="text-muted-foreground/70 text-xs">{{ applyHint }}{{ actionHint }}{{ fieldHint }}</p>
    </div>

    <!-- 右侧：控件；滑块与输入框允许随剩余宽度收缩，避免窄屏溢出容器 -->
    <div
      class="flex items-center gap-2"
      :class="
        field.type === 'slider'
          ? 'max-w-64 min-w-0 flex-1 justify-end'
          : field.type === 'input'
            ? 'w-64 max-w-[calc(100%_-_11.5rem)] min-w-0 shrink justify-end'
            : 'shrink-0'
      "
    >
      <Button v-if="canRestart" variant="outline" size="sm" :disabled="restarting" @click="restartApp">
        {{ restarting ? "重启中..." : "重启应用" }}
      </Button>

      <Switch v-if="isBoolean(field)" v-model="value" :disabled="field.disabled" />

      <Input
        v-else-if="field.type === 'input'"
        v-model="value"
        class="w-full min-w-0"
        type="text"
        :placeholder="field.placeholder"
        :disabled="field.disabled"
      />

      <div v-else-if="field.type === 'path'" class="flex shrink-0 items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          class="shrink-0"
          :disabled="field.disabled || pickingDirectory || !pathSupported"
          :title="!pathSupported ? '当前平台暂不支持选择本地文件夹' : '选择文件夹'"
          @click="pickResourceDirectory"
        >
          <Loader v-if="pickingDirectory" class="size-3.5 animate-spin" />
          <FolderOpen v-else class="size-3.5" />
          {{ pickingDirectory ? "选择中..." : "选择" }}
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="shrink-0"
          :disabled="field.disabled || openingFolder || !pathSupported || !canOpenFolder"
          :title="
            !pathSupported ? '当前平台暂不支持打开本地文件夹' : canOpenFolder ? '在文件管理器中打开当前资源文件夹' : '请先选择或输入资源文件夹路径'
          "
          @click="openResourceFolder"
        >
          <Loader v-if="openingFolder" class="size-3.5 animate-spin" />
          <FolderSymlink v-else class="size-3.5" />
          {{ openingFolder ? "打开中..." : "打开" }}
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="shrink-0"
          :disabled="field.disabled || resettingPath || !pathSupported"
          :title="!pathSupported ? pathText.resetUnsupported : '恢复为程序默认存储路径'"
          @click="resetResourcePath"
        >
          <Loader v-if="resettingPath" class="size-3.5 animate-spin" />
          <RotateCcw v-else class="size-3.5" />
          {{ resettingPath ? "重置中..." : "重置" }}
        </Button>
      </div>

      <div v-else-if="field.type === 'color'" class="flex items-center gap-2">
        <Input
          :model-value="value"
          class="w-24 font-mono text-xs uppercase"
          maxlength="7"
          :disabled="field.disabled"
          @update:model-value="onColorTextChange"
        />
        <input
          type="color"
          :value="colorValue"
          :disabled="field.disabled"
          class="border-input h-7 w-10 shrink-0 cursor-pointer rounded-md border bg-transparent p-0.5 disabled:cursor-not-allowed disabled:opacity-50"
          @input="onColorInput"
        />
      </div>

      <div v-else-if="field.type === 'slider'" class="flex w-full min-w-0 items-center gap-3">
        <Slider :model-value="[value]" :min="field.min" :max="field.max" :step="field.step" class="flex-1" @update:model-value="onSliderChange" />
        <span class="text-muted-foreground w-12 text-right text-xs tabular-nums">
          {{ field.format ? field.format(value) : value }}
        </span>
      </div>

      <Button v-else-if="field.type === 'action'" variant="outline" size="sm" :disabled="actionDisabled" :title="actionHint" @click="field.action()">
        {{ field.buttonLabel }}
      </Button>
    </div>
  </div>
</template>
