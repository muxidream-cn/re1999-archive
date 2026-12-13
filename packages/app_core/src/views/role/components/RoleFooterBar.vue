<script setup lang="ts">
import { ROLE_PAGE_SIZE_ITEMS } from "@app/core/views/role/config"
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationNext, PaginationPrevious } from "@shadcn/ui/pagination"

const props = defineProps({
  /** 当前筛选结果总数 */
  filteredCount: {
    type: Number,
    default: 0,
  },
  /** 角色总数 */
  allCount: {
    type: Number,
    default: 0,
  },
  /** 是否存在生效中的筛选条件 */
  hasActiveFilter: {
    type: Boolean,
    default: false,
  },
  /** 总页数 */
  pageCount: {
    type: Number,
    default: 1,
  },
})

/** 当前页码 */
const page = defineModel<number>("page", { default: 1 })
/** 每页条数(0 表示不分页) */
const pageSize = defineModel<number>("pageSize", { default: 20 })

/** 是否启用分页(每页条数为 0 即不分页) */
const paginated = computed(() => pageSize.value > 0)
/** 是否需要展示页码控件(单页时不展示，减少干扰) */
const showPager = computed(() => paginated.value && props.pageCount > 1)
</script>

<template>
  <div class="bg-card flex flex-col gap-2 border-t px-3 py-2 md:flex-row md:items-center md:justify-between">
    <!-- 总数 -->
    <p class="text-muted-foreground text-xs">
      共 <span class="text-foreground font-medium">{{ filteredCount }}</span> 个角色
      <span v-if="hasActiveFilter">（已筛选，全部 {{ allCount }} 个）</span>
    </p>

    <Pagination
      v-if="showPager"
      v-model:page="page"
      :items-per-page="pageSize"
      :total="filteredCount"
      :sibling-count="1"
      show-edges
      class="mx-0 w-auto"
    >
      <PaginationContent v-slot="{ items }">
        <PaginationPrevious size="icon-sm" />

        <!-- 窄屏只展示当前页/总页数，避免页码挤压 -->
        <span class="text-muted-foreground min-w-14 text-center text-xs sm:hidden">
          <span class="text-foreground font-medium">{{ page }}</span>
          / {{ pageCount }}
        </span>

        <template v-for="(item, index) in items" :key="`pager-${index}`">
          <PaginationEllipsis v-if="item.type === 'ellipsis'" class="hidden size-6 sm:flex" />
          <PaginationItem v-else :value="item.value" :is-active="item.value === page" size="icon-sm" class="hidden sm:inline-flex" />
        </template>

        <PaginationNext size="icon-sm" />
      </PaginationContent>
    </Pagination>

    <!-- 分页控件 -->
    <div class="flex flex-wrap items-center gap-2">
      <Select v-model="pageSize">
        <SelectTrigger class="h-7 w-28 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="item in ROLE_PAGE_SIZE_ITEMS" :key="item.value" :value="item.value">{{ item.label }}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  </div>
</template>
