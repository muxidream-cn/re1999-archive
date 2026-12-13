<script setup lang="ts">
import { Pencil, SearchX, Trash2 } from "@lucide/vue"

import { RoleManageItem } from "@app/core/apis/role/type"
import useVirtualRows from "@app/core/hooks/useVirtualRows"
import {
  getRoleStatusMeta,
  ROLE_TAG_DISPLAY_LIMIT,
  RoleTimeFormat,
  type RoleColumnKey,
  type RoleTimeFormatType,
  splitRoleTags,
} from "@app/core/views/role/config"

import RoleTime from "./RoleTime.vue"

const props = defineProps({
  /** 当前页角色列表 */
  list: {
    type: Array as PropType<RoleManageItem[]>,
    default: () => [],
  },
  /** 是否加载中 */
  isLoading: {
    type: Boolean,
    default: false,
  },
  /** 是否存在生效中的筛选条件 */
  hasActiveFilter: {
    type: Boolean,
    default: false,
  },
  /** 可见列的 key 列表 */
  visibleColumnKeys: {
    type: Array as PropType<RoleColumnKey[]>,
    default: () => [],
  },
  /** 时间显示格式 */
  timeFormat: {
    type: String as PropType<RoleTimeFormatType>,
    default: RoleTimeFormat.relative,
  },
})

const emit = defineEmits<{
  /** 打开角色详情 */
  (e: "open", role: RoleManageItem): void
  /** 编辑某个角色 */
  (e: "edit", role: RoleManageItem): void
  /** 删除某个角色 */
  (e: "delete", role: RoleManageItem): void
  /** 清空筛选 */
  (e: "reset"): void
}>()

/** 固定卡片高度，保证窗口化计算稳定 */
const CARD_HEIGHT = 176
/** 加载占位卡片数 */
const SKELETON_CARDS = 4
/** 卡片之间的间距(通过内边距实现) */
const CARD_GAP = 8

const { containerRef, visibleRows, totalHeight, offsetOf, scrollToTop } = useVirtualRows(() => props.list, {
  itemHeight: CARD_HEIGHT + CARD_GAP,
})

/** 可见字段集合 */
const visibility = computed(() => new Set(props.visibleColumnKeys))

/** 是否展示时间行 */
const showTimes = computed(() => visibility.value.has("created_time") || visibility.value.has("updated_time"))

/**
 * 点击卡片空白处打开详情(详情对任意状态的角色都可浏览)
 * @param role 目标角色
 */
const onCardClick = (role: RoleManageItem) => {
  emit("open", role)
}

/**
 * 需要展示的标签
 * @param item 角色
 */
const visibleTags = (item: RoleManageItem) => splitRoleTags(item.tags).slice(0, ROLE_TAG_DISPLAY_LIMIT + 1)

/**
 * 被折叠的标签数量
 * @param item 角色
 */
const hiddenTagCount = (item: RoleManageItem) => Math.max(0, splitRoleTags(item.tags).length - (ROLE_TAG_DISPLAY_LIMIT + 1))

defineExpose({ scrollToTop })
</script>

<template>
  <div ref="containerRef" class="h-full overflow-y-auto p-1">
    <div class="relative" :style="{ height: `${totalHeight}px` }">
      <!-- 加载态 -->
      <template v-if="isLoading">
        <div
          v-for="card in SKELETON_CARDS"
          :key="`skeleton-${card}`"
          class="bg-card absolute inset-x-0 rounded-xl border p-3"
          :style="{ top: `${(card - 1) * (CARD_HEIGHT + CARD_GAP)}px`, height: `${CARD_HEIGHT}px` }"
        >
          <Skeleton class="mb-3 h-5 w-1/2" />
          <Skeleton class="mb-2 h-4 w-3/4" />
          <Skeleton class="h-4 w-2/3" />
        </div>
      </template>

      <!-- 空状态 -->
      <div v-else-if="!list.length" class="flex flex-col items-center gap-3 py-12">
        <SearchX class="text-muted-foreground size-8" />
        <p class="text-muted-foreground text-sm">{{ hasActiveFilter ? "没有符合筛选条件的角色" : "暂无角色信息" }}</p>
        <Button v-if="hasActiveFilter" variant="outline" @click="emit('reset')">清空筛选</Button>
      </div>

      <!-- 虚拟卡片 -->
      <template v-else>
        <div
          v-for="row in visibleRows"
          :key="row.data.id"
          class="absolute inset-x-0"
          :style="{ top: `${offsetOf(row.index)}px`, height: `${CARD_HEIGHT}px` }"
        >
          <Card class="h-full cursor-pointer gap-1.5 overflow-hidden p-3 transition-shadow hover:shadow-md" @click="onCardClick(row.data)">
            <div class="flex items-start justify-between gap-2">
              <div class="flex min-w-0 flex-col">
                <span class="truncate text-base font-semibold">{{ row.data.name }}</span>
                <span v-if="visibility.has('id')" class="text-muted-foreground font-mono text-[10px]">ID {{ row.data.id }}</span>
              </div>
              <Badge v-if="visibility.has('status')" variant="outline" :class="getRoleStatusMeta(row.data.status).badgeClass">
                {{ getRoleStatusMeta(row.data.status).label }}
              </Badge>
            </div>

            <div v-if="visibility.has('camp') || visibility.has('race')" class="flex flex-wrap gap-1">
              <Badge v-if="visibility.has('camp')" variant="outline" class="font-normal">
                <span class="text-muted-foreground mr-1">阵营</span>{{ row.data.camp }}
              </Badge>
              <Badge v-if="visibility.has('race')" variant="outline" class="font-normal">
                <span class="text-muted-foreground mr-1">种族</span>{{ row.data.race }}
              </Badge>
            </div>

            <div v-if="visibility.has('tags') && row.data.tags?.trim()" class="flex flex-wrap gap-1 overflow-hidden">
              <Badge v-for="tag in visibleTags(row.data)" :key="tag" variant="secondary" class="font-normal">{{ tag }}</Badge>
              <Badge v-if="hiddenTagCount(row.data) > 0" variant="outline" :title="row.data.tags" class="text-muted-foreground">
                +{{ hiddenTagCount(row.data) }}
              </Badge>
            </div>

            <div v-if="showTimes" class="text-muted-foreground flex flex-wrap gap-x-3 text-[10px]">
              <span v-if="visibility.has('created_time')" class="flex items-center gap-1">
                创建
                <RoleTime :value="row.data.created_time" :format="timeFormat" />
              </span>
              <span v-if="visibility.has('updated_time')" class="flex items-center gap-1">
                更新
                <RoleTime :value="row.data.updated_time" :format="timeFormat" />
              </span>
            </div>

            <div class="mt-auto flex items-center justify-end gap-2">
              <Button
                variant="outline"
                size="lg"
                :disabled="!getRoleStatusMeta(row.data.status).canEdit"
                :title="getRoleStatusMeta(row.data.status).description"
                @click.stop="emit('edit', row.data)"
              >
                <Pencil />
                编辑
              </Button>
              <Button
                variant="destructive"
                size="lg"
                :disabled="!getRoleStatusMeta(row.data.status).canDelete"
                :title="getRoleStatusMeta(row.data.status).description"
                @click.stop="emit('delete', row.data)"
              >
                <Trash2 />
                删除
              </Button>
            </div>
          </Card>
        </div>
      </template>
    </div>
  </div>
</template>
