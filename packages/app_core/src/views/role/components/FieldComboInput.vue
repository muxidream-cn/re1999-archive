<script setup lang="ts">
import { Check, ChevronsUpDown, Plus } from "@lucide/vue"

import {
  Combobox,
  ComboboxAnchor,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxSeparator,
  ComboboxTrigger,
  ComboboxViewport,
} from "@shadcn/ui/combobox"

const props = defineProps({
  /** 触发器 id，用于 Label 关联 */
  id: {
    type: String,
    default: undefined,
  },
  /** 建议选项(来自现有角色数据) */
  options: {
    type: Array as PropType<SelectOptionType[]>,
    default: () => [],
  },
  /** 未选择时的占位文案 */
  placeholder: {
    type: String,
    default: "",
  },
  /** 是否为校验失败态 */
  invalid: {
    type: Boolean,
    default: false,
  },
})

/** 输入值，既可以是已有选项，也可以是新输入的内容 */
const value = defineModel<string>({ default: "" })

/** 列表内搜索框文本 */
const searchText = ref("")

/** 搜索词(去除首尾空格) */
const trimmedSearch = computed(() => searchText.value.trim())

/** 搜索词是否已存在于现有选项中 */
const isExisting = computed(() => props.options.some((item) => String(item.value).toLowerCase() === trimmedSearch.value.toLowerCase()))

/** 是否展示「使用当前输入新增」的选项 */
const canCreate = computed(() => Boolean(trimmedSearch.value) && !isExisting.value && trimmedSearch.value !== value.value.trim())
</script>

<template>
  <Combobox v-model="value">
    <ComboboxAnchor as-child>
      <ComboboxTrigger as-child>
        <Button :id="id" variant="outline" class="w-full justify-between font-normal" :aria-invalid="invalid">
          <span class="truncate">{{ value.trim() || placeholder }}</span>
          <ChevronsUpDown class="opacity-50" />
        </Button>
      </ComboboxTrigger>
    </ComboboxAnchor>

    <ComboboxList align="start">
      <ComboboxInput v-model="searchText" placeholder="搜索或直接输入新值" />
      <ComboboxViewport class="max-h-56">
        <ComboboxEmpty>没有匹配项，可直接输入新增</ComboboxEmpty>
        <ComboboxGroup>
          <ComboboxItem v-for="option in options" :key="String(option.value)" :value="String(option.value)">
            {{ option.label }}
            <ComboboxItemIndicator>
              <Check />
            </ComboboxItemIndicator>
          </ComboboxItem>
        </ComboboxGroup>
        <template v-if="canCreate">
          <ComboboxSeparator />
          <ComboboxGroup>
            <ComboboxItem :value="trimmedSearch">
              <Plus />
              使用「{{ trimmedSearch }}」
            </ComboboxItem>
          </ComboboxGroup>
        </template>
      </ComboboxViewport>
    </ComboboxList>
  </Combobox>
</template>
