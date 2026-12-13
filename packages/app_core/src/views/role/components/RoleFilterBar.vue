<script setup lang="ts">
import { RotateCcw, SearchIcon } from "@lucide/vue"

import FilterMultiSelect from "@app/core/components/custom/filter/FilterMultiSelect.vue"
import FilterTags from "@app/core/components/custom/filter/FilterTags.vue"
import Tag from "@app/core/components/custom/Tag.vue"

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
  /** 是否存在生效中的筛选条件 */
  hasActiveFilter: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits<{
  /** 清空全部筛选条件 */
  (e: "reset"): void
}>()

/** 关键字 */
const keyword = defineModel<string>("keyword", { default: "" })
/** 阵营已选项 */
const camp = defineModel<SelectOptionType[]>("camp", { default: () => [] })
/** 种族已选项 */
const race = defineModel<SelectOptionType[]>("race", { default: () => [] })
/** 状态已选项 */
const status = defineModel<SelectOptionType[]>("status", { default: () => [] })

/**
 * 移除阵营已选项
 * @param index 索引
 */
const removeCamp = (index: number) => {
  camp.value = camp.value.filter((_, i) => i !== index)
}

/**
 * 移除种族已选项
 * @param index 索引
 */
const removeRace = (index: number) => {
  race.value = race.value.filter((_, i) => i !== index)
}

/**
 * 移除状态已选项
 * @param index 索引
 */
const removeStatus = (index: number) => {
  status.value = status.value.filter((_, i) => i !== index)
}
</script>

<template>
  <Card v-motion-slide-bottom class="relative z-20 gap-0 overflow-visible p-2.5 md:p-4">
    <!-- PC 端始终一行(4 列)，移动端均分 2x2 -->
    <div class="grid grid-cols-2 gap-x-3 gap-y-3 md:grid-cols-4 md:items-end">
      <!-- 关键字 -->
      <div class="min-w-0">
        <Label class="mb-2 text-sm">关键字</Label>
        <div class="relative">
          <SearchIcon class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input v-model="keyword" class="pl-8" placeholder="搜索角色名称或标签" />
        </div>
      </div>

      <!-- 阵营 -->
      <FilterMultiSelect v-model="camp" class="min-w-0" label="阵营" :options="campOptions" empty-text="没有匹配的阵营" />

      <!-- 种族 -->
      <FilterMultiSelect v-model="race" class="min-w-0" label="种族" :options="raceOptions" empty-text="没有匹配的种族" />

      <!-- 状态 -->
      <FilterMultiSelect v-model="status" class="min-w-0" label="状态" :options="statusOptions" placeholder="不限状态" empty-text="没有匹配的状态" />
    </div>

    <Separator class="my-2 md:my-3" />

    <!-- 当前已选(清空按钮固定在该行末尾) -->
    <div class="flex min-h-6 flex-row flex-wrap items-center gap-0">
      <Label class="text-muted-foreground text-sm">
        <span class="md:hidden">已选：</span>
        <span class="hidden md:inline">当前已选：</span>
      </Label>
      <Tag v-if="keyword.trim()" v-motion-slide-left class="bg-tag-type text-tag-foreground" :label="keyword" @delete="keyword = ''" />
      <FilterTags default-label="不限阵营" :tag-class="'bg-tag-version text-tag-foreground'" :list="camp" :remove="removeCamp" />
      <FilterTags default-label="不限种族" :tag-class="'bg-tag-role text-tag-foreground'" :list="race" :remove="removeRace" />
      <FilterTags default-label="不限状态" :tag-class="'bg-tag-order text-tag-foreground'" :list="status" :remove="removeStatus" />
      <Button variant="outline" size="sm" class="ml-auto shrink-0" :disabled="!hasActiveFilter" @click="emit('reset')">
        <RotateCcw />
        <span class="md:hidden">清空</span>
        <span class="hidden md:inline">清空筛选</span>
      </Button>
    </div>
  </Card>
</template>
