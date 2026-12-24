<script setup lang="ts">
import { Settings2 } from "@lucide/vue"

import MobileDrawer from "@app/core/components/custom/drawer/MobileDrawer.vue"
import useDevice from "@app/core/hooks/useDevice"

import RoleColumnSettingsPanel from "./RoleColumnSettingsPanel.vue"

import type { RoleColumnKey, RoleColumnOption, RoleTimeFormatType } from "@app/core/views/role/config"

defineProps({
  /** 列设置项 */
  columnOptions: {
    type: Array as PropType<RoleColumnOption[]>,
    default: () => [],
  },
  /** 齿轮按钮尺寸(默认 icon-sm；页头工具条传 lg 与同排按钮对齐) */
  size: {
    type: String as PropType<"icon-sm" | "lg">,
    default: "icon-sm",
  },
})

const emit = defineEmits<{
  /** 切换列显示 */
  (e: "toggle-column", key: RoleColumnKey, visible: boolean): void
  /** 还原默认设置(列显隐/时间格式/每页条数) */
  (e: "reset"): void
}>()

const timeFormat = defineModel<RoleTimeFormatType>("timeFormat", { required: true })
const pageSize = defineModel<number>("pageSize", { required: true })

const { isMobile } = useDevice()

const settingsOpen = ref(false)
/** 桌面 Popover 的透明遮罩；移动端不使用 */
const maskVisible = ref(false)
const maskPressing = ref(false)

watch(settingsOpen, (value) => {
  if (isMobile.value) {
    maskVisible.value = false
    return
  }
  if (value) {
    maskVisible.value = true
    return
  }
  if (!maskPressing.value) maskVisible.value = false
})

const closeDesktopSettings = () => {
  maskPressing.value = false
  maskVisible.value = false
  settingsOpen.value = false
}

// 断点切换时关闭面板，避免 Popover 与抽屉状态混在一起
watch(isMobile, () => {
  maskVisible.value = false
  settingsOpen.value = false
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="!isMobile && maskVisible"
      class="pointer-events-auto fixed inset-0 z-40"
      @pointerdown="maskPressing = true"
      @pointercancel="closeDesktopSettings"
      @click="closeDesktopSettings"
    />
  </Teleport>

  <!-- 移动端：按钮打开右入全屏抽屉 -->
  <Button v-if="isMobile" variant="outline" :size="size" title="列表设置" @click="settingsOpen = true">
    <Settings2 />
    <span class="md:hidden">设置</span>
    <span class="hidden md:inline">列表设置</span>
  </Button>

  <!-- 桌面端：保留原 Popover -->
  <Popover v-else v-model:open="settingsOpen">
    <PopoverTrigger as-child>
      <Button variant="outline" :size="size" title="列表设置">
        <Settings2 />
        <span class="md:hidden">设置</span>
        <span class="hidden md:inline">列表设置</span>
      </Button>
    </PopoverTrigger>

    <PopoverContent align="end" class="max-h-(--reka-popover-content-available-height) w-72 gap-0 overflow-y-auto overscroll-contain p-0">
      <RoleColumnSettingsPanel
        v-model:time-format="timeFormat"
        v-model:page-size="pageSize"
        :column-options="columnOptions"
        @toggle-column="(key, visible) => emit('toggle-column', key, visible)"
        @reset="emit('reset')"
      />
    </PopoverContent>
  </Popover>

  <MobileDrawer v-if="isMobile" v-model:open="settingsOpen" title="列表设置">
    <div class="p-2">
      <RoleColumnSettingsPanel
        v-model:time-format="timeFormat"
        v-model:page-size="pageSize"
        :column-options="columnOptions"
        @toggle-column="(key, visible) => emit('toggle-column', key, visible)"
        @reset="emit('reset')"
      />
    </div>
  </MobileDrawer>
</template>
