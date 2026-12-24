<script setup lang="ts">
import { ChevronRight } from "@lucide/vue"

import ResponsiveDialog from "@app/core/components/custom/dialog/ResponsiveDialog.vue"
import { cn } from "@app/core/lib/utils"

interface SettingsSelectOption {
  label: string
  value: string
  disabled?: boolean
}

const props = withDefaults(
  defineProps<{
    /** 设置项标题 */
    label: string
    /** 悬浮说明 */
    description?: string
    /** 标题下方的状态提示 */
    hint?: string
    /** 抽屉标题，缺省使用 label */
    title?: string
    /** 未匹配到选项时的占位文案 */
    placeholder?: string
    /** 可选列表 */
    options: readonly SettingsSelectOption[]
    modelValue: string | undefined
    disabled?: boolean
  }>(),
  {
    description: "",
    hint: "",
    title: "",
    placeholder: "请选择",
    disabled: false,
  }
)

const emit = defineEmits<{ "update:modelValue": [value: string] }>()

const open = ref(false)

/** 当前选中项文案 */
const currentLabel = computed(() => props.options.find((option) => option.value === props.modelValue)?.label ?? props.placeholder)

/**
 * 选中某个选项：立即回写并关闭抽屉
 * @param option 被点击的选项
 */
const select = (option: SettingsSelectOption) => {
  if (option.disabled) return
  emit("update:modelValue", option.value)
  open.value = false
}
</script>

<template>
  <button
    type="button"
    class="flex w-full items-center justify-between gap-6 py-4 text-left first:pt-0 last:pb-0 disabled:pointer-events-none disabled:opacity-50"
    :disabled="disabled"
    @click="open = true"
  >
    <span class="flex min-w-0 flex-1 flex-col gap-1 text-left">
      <span class="w-40 shrink-0 text-sm sm:w-56" :title="description">{{ label }}</span>
      <span v-if="hint" class="text-muted-foreground/70 text-xs">{{ hint }}</span>
    </span>
    <span class="text-muted-foreground flex shrink-0 items-center gap-1 text-sm">
      <span class="max-w-48 truncate">{{ currentLabel }}</span>
      <ChevronRight class="size-4 shrink-0" />
    </span>
  </button>

  <ResponsiveDialog v-model:open="open" :title="title || label" :description="description" dialog-class="sm:max-w-md" hide-mobile-footer>
    <div class="min-h-0 flex-1 overflow-y-auto p-2" role="radiogroup" :aria-label="label">
      <button
        v-for="option in options"
        :key="option.value"
        type="button"
        role="radio"
        :aria-checked="option.value === modelValue"
        :disabled="option.disabled"
        class="hover:bg-muted/50 flex w-full items-center justify-between gap-3 rounded-md px-3 py-2.5 text-left text-sm transition-colors disabled:pointer-events-none disabled:opacity-50"
        :class="cn(option.value === modelValue && 'bg-muted/40')"
        @click="select(option)"
      >
        <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
        <span
          class="flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors"
          :class="option.value === modelValue ? 'border-primary' : 'border-input'"
        >
          <span v-if="option.value === modelValue" class="bg-primary size-2 rounded-full" />
        </span>
      </button>
    </div>
  </ResponsiveDialog>
</template>
