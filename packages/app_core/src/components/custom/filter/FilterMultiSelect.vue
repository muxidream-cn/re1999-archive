<script setup lang="ts">
import { CheckIcon, ChevronsUpDownIcon } from "@lucide/vue"

const props = defineProps({
  /** 字段名 */
  label: {
    type: String,
    required: true,
  },
  /** 可选项 */
  options: {
    type: Array as PropType<SelectOptionType[]>,
    default: () => [],
  },
  /** 未选中时的占位文案 */
  placeholder: {
    type: String,
    default: "不限",
  },
  /** 搜索框占位文案 */
  searchPlaceholder: {
    type: String,
    default: "搜索...",
  },
  /** 无匹配项时的提示文案 */
  emptyText: {
    type: String,
    default: "没有匹配项",
  },
})

const selected = defineModel<SelectOptionType[]>({ default: () => [] })

/** 解决移动端每次选择都会弹出输入框 */
const isFocus = ref(false)

/** 触发器上展示的文本 */
const selectedText = computed(() => (selected.value.length ? selected.value.map((item) => item.label).join("、") : props.placeholder))
</script>

<template>
  <div>
    <Label class="mb-2 text-sm">{{ label }}({{ options.length }})</Label>
    <Combobox v-model="selected" multiple by="label">
      <ComboboxAnchor as-child>
        <ComboboxTrigger as-child>
          <Button variant="outline" class="w-full justify-between font-normal">
            <span class="truncate">{{ selectedText }}</span>
            <ChevronsUpDownIcon class="opacity-50" />
          </Button>
        </ComboboxTrigger>
      </ComboboxAnchor>
      <ComboboxList align="start">
        <ComboboxInput :inputmode="isFocus ? null : 'none'" :placeholder="searchPlaceholder" @click="isFocus = true" @blur="isFocus = false" />
        <ComboboxViewport class="max-h-60">
          <ComboboxEmpty>{{ emptyText }}</ComboboxEmpty>
          <ComboboxGroup>
            <ComboboxItem v-for="item in options" :key="String(item.value)" :value="item">
              {{ item.label }}
              <ComboboxItemIndicator>
                <CheckIcon />
              </ComboboxItemIndicator>
            </ComboboxItem>
          </ComboboxGroup>
        </ComboboxViewport>
      </ComboboxList>
    </Combobox>
  </div>
</template>
