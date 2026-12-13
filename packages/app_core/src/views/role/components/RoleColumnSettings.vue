<script setup lang="ts">
import { Check, RotateCcw, Settings2 } from "@lucide/vue"

import {
  ROLE_PAGE_SIZE_ITEMS,
  ROLE_TIME_FORMAT_OPTIONS,
  type RoleColumnKey,
  type RoleColumnOption,
  type RoleTimeFormatType,
} from "@app/core/views/role/config"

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
  /**
   * 切换列显示
   * @param key 列 key
   * @param visible 是否显示
   */
  (e: "toggle-column", key: RoleColumnKey, visible: boolean): void
  /** 还原默认设置(列显隐/时间格式/每页条数) */
  (e: "reset"): void
}>()

/** 时间显示格式 */
const timeFormat = defineModel<RoleTimeFormatType>("timeFormat", { required: true })
/** 每页条数(0 表示不分页) */
const pageSize = defineModel<number>("pageSize", { required: true })

/** 设置面板开关 */
const settingsOpen = ref(false)
/** 透明遮罩是否显示(生命周期独立于面板，保证整次点击都落在遮罩上) */
const maskVisible = ref(false)
/** 本次按下是否发生在遮罩上(用于区分"点遮罩关闭"与 ESC 等其它关闭方式) */
const maskPressing = ref(false)

watch(settingsOpen, (value) => {
  if (value) {
    maskVisible.value = true
    return
  }
  // 点遮罩时由遮罩的 click 自行收起，避免 pointerdown 阶段就被卸载导致点击落到底层元素
  if (!maskPressing.value) maskVisible.value = false
})

/** 关闭面板并收起遮罩 */
const closeSettings = () => {
  maskPressing.value = false
  maskVisible.value = false
  settingsOpen.value = false
}
</script>

<template>
  <!-- 透明遮罩：面板打开时铺满视口，点空白只关闭面板，不会触发下层按钮或表格行 -->
  <Teleport to="body">
    <div
      v-if="maskVisible"
      class="pointer-events-auto fixed inset-0 z-40"
      @pointerdown="maskPressing = true"
      @pointercancel="closeSettings"
      @click="closeSettings"
    />
  </Teleport>

  <Popover v-model:open="settingsOpen">
    <PopoverTrigger as-child>
      <Button variant="outline" :size="size" title="列表设置">
        <Settings2 />
        <span class="md:hidden">设置</span>
        <span class="hidden md:inline">列表设置</span>
      </Button>
    </PopoverTrigger>

    <PopoverContent align="end" class="max-h-(--reka-popover-content-available-height) w-72 gap-0 overflow-y-auto overscroll-contain p-0">
      <!-- 内层 Select 展开时 reka 会把 Popover 内容置为 pointer-events:none，这里显式恢复，避免点击穿透到下方表格 -->
      <div class="pointer-events-auto">
        <!-- 显示字段 -->
        <section class="p-3">
          <p class="text-muted-foreground text-xs font-medium tracking-wide uppercase">显示字段</p>
          <div class="mt-1.5 space-y-0.5">
            <div
              v-for="column in columnOptions"
              :key="column.key"
              class="hover:bg-muted/60 flex h-8 items-center justify-between gap-2 rounded-md px-1.5 transition-colors"
              :class="column.required ? 'cursor-not-allowed' : 'cursor-pointer'"
            >
              <Label class="flex items-center gap-1.5 text-xs font-normal">
                {{ column.label }}
                <span v-if="column.required" class="text-muted-foreground text-[10px]">必选</span>
              </Label>
              <Switch
                :model-value="column.visible"
                :disabled="column.required"
                @update:model-value="(value: boolean) => emit('toggle-column', column.key, value)"
              />
            </div>
          </div>
        </section>

        <Separator />

        <!-- 时间格式 -->
        <section class="p-3">
          <p class="text-muted-foreground text-xs font-medium tracking-wide uppercase">时间格式</p>
          <div class="mt-1.5 space-y-0.5">
            <button
              v-for="option in ROLE_TIME_FORMAT_OPTIONS"
              :key="option.value"
              type="button"
              class="hover:bg-muted flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors"
              :class="timeFormat === option.value ? 'bg-muted/70' : ''"
              @click="timeFormat = option.value"
            >
              <span class="flex flex-col">
                <span class="text-xs">{{ option.label }}</span>
                <span class="text-muted-foreground text-[10px]">{{ option.hint }}</span>
              </span>
              <Check v-if="timeFormat === option.value" class="text-primary size-4 shrink-0" />
            </button>
          </div>
        </section>

        <Separator />

        <!-- 分页(每页条数为 0 时不分页) -->
        <section class="space-y-2 p-3">
          <p class="text-muted-foreground text-xs font-medium tracking-wide uppercase">分页</p>
          <div class="flex items-center justify-between gap-2">
            <Label class="text-xs font-normal">每页条数</Label>
            <Select v-model="pageSize">
              <SelectTrigger class="h-7 w-28 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="item in ROLE_PAGE_SIZE_ITEMS" :key="item.value" :value="item.value">{{ item.label }}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <p v-if="pageSize === 0" class="text-muted-foreground text-[10px] leading-relaxed">选择「不分页」时，列表将展示全部角色并启用虚拟滚动</p>
        </section>

        <Separator />

        <!-- 还原默认 -->
        <div class="p-2">
          <Button variant="ghost" class="w-full justify-center" size="sm" title="还原列显隐、时间格式与每页条数" @click="emit('reset')">
            <RotateCcw />
            还原默认设置
          </Button>
        </div>
      </div>
    </PopoverContent>
  </Popover>
</template>
