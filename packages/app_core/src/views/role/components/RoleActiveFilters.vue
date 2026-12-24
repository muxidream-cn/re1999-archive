<script setup lang="ts">
import { RotateCcw } from "@lucide/vue"

import FilterTags from "@app/core/components/custom/filter/FilterTags.vue"
import Tag from "@app/core/components/custom/Tag.vue"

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
 * 移除某个已选阵营
 * @param index 索引
 */
const removeCamp = (index: number) => {
  camp.value = camp.value.filter((_, i) => i !== index)
}

/**
 * 移除某个已选种族
 * @param index 索引
 */
const removeRace = (index: number) => {
  race.value = race.value.filter((_, i) => i !== index)
}

/**
 * 移除某个已选状态
 * @param index 索引
 */
const removeStatus = (index: number) => {
  status.value = status.value.filter((_, i) => i !== index)
}
</script>

<template>
  <div class="flex min-h-6 flex-row flex-wrap items-center gap-0">
    <!-- 当前已选(清空按钮固定在该行末尾) -->
    <Label class="text-muted-foreground text-sm">已选：</Label>
    <Tag v-if="keyword.trim()" v-motion-slide-left class="bg-tag-type text-tag-foreground" :label="keyword" @delete="keyword = ''" />
    <FilterTags default-label="不限阵营" :tag-class="'bg-tag-version text-tag-foreground'" :list="camp" :remove="removeCamp" />
    <FilterTags default-label="不限种族" :tag-class="'bg-tag-role text-tag-foreground'" :list="race" :remove="removeRace" />
    <FilterTags default-label="不限状态" :tag-class="'bg-tag-order text-tag-foreground'" :list="status" :remove="removeStatus" />
    <Button variant="outline" size="sm" class="ml-auto shrink-0" @click="emit('reset')">
      <RotateCcw />
      <span>清空</span>
    </Button>
  </div>
</template>
