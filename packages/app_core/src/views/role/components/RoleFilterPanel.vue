<script setup lang="ts">
import { SearchIcon } from "@lucide/vue"

import FilterMultiSelect from "@app/core/components/custom/filter/FilterMultiSelect.vue"

defineProps({
  /** 阵营筛选项 */
  campOptions: {
    type: Array as PropType<SelectOptionType[]>,
    default: () => [],
  },
  /** 种族筛选项 */
  raceOptions: {
    type: Array as PropType<SelectOptionType[]>,
    default: () => [],
  },
  /** 状态筛选项 */
  statusOptions: {
    type: Array as PropType<SelectOptionType[]>,
    default: () => [],
  },
  /** 筛选项是否单列纵排（筛选抽屉内使用） */
  stacked: {
    type: Boolean,
    default: false,
  },
  /** 标签名与控件同行排列（移动端筛选抽屉内使用） */
  inlineControl: {
    type: Boolean,
    default: false,
  },
})

/** 关键字 */
const keyword = defineModel<string>("keyword", { default: "" })
/** 阵营已选项 */
const camp = defineModel<SelectOptionType[]>("camp", { default: () => [] })
/** 种族已选项 */
const race = defineModel<SelectOptionType[]>("race", { default: () => [] })
/** 状态已选项 */
const status = defineModel<SelectOptionType[]>("status", { default: () => [] })
</script>

<template>
  <div>
    <!-- 桌面端按 4 列排布；抽屉内 stacked 时每个筛选项独占一行 -->
    <div :class="stacked ? 'grid grid-cols-1 gap-y-3' : 'grid grid-cols-2 gap-x-3 gap-y-3 md:grid-cols-4 md:items-end'">
      <div :class="inlineControl ? 'flex min-w-0 items-center gap-2' : 'min-w-0'">
        <Label :class="inlineControl ? 'w-20 shrink-0 text-sm' : 'mb-2 text-sm'">关键字</Label>
        <div class="relative min-w-0 flex-1">
          <SearchIcon class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input v-model="keyword" class="pl-8" placeholder="搜索角色名称或标签" />
        </div>
      </div>

      <FilterMultiSelect v-model="camp" class="min-w-0" label="阵营" :options="campOptions" empty-text="没有匹配的阵营" :inline="inlineControl" />
      <FilterMultiSelect v-model="race" class="min-w-0" label="种族" :options="raceOptions" empty-text="没有匹配的种族" :inline="inlineControl" />
      <FilterMultiSelect
        v-model="status"
        class="min-w-0"
        label="状态"
        :options="statusOptions"
        placeholder="不限状态"
        empty-text="没有匹配的状态"
        :inline="inlineControl"
      />
    </div>
  </div>
</template>
