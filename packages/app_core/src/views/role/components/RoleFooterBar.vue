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
  <div class="bg-card flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
    <!-- 总数 -->
    <p class="text-muted-foreground text-xs">
      <span v-if="hasActiveFilter"
        >已筛选 <span class="text-foreground font-medium">{{ filteredCount }} / </span></span
      ><span v-else>共 </span> <span class="text-foreground font-medium">{{ allCount }}</span> 条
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
      <!-- 窄屏可用空间不足时换行，避免页码被裁切 -->
      <PaginationContent v-slot="{ items }" class="flex-wrap justify-center">
        <PaginationPrevious size="icon-sm" />

        <template v-for="(item, index) in items" :key="`pager-${index}`">
          <PaginationEllipsis v-if="item.type === 'ellipsis'" class="size-6" />
          <PaginationItem v-else :value="item.value" :is-active="item.value === page" size="icon-sm" />
        </template>

        <PaginationNext size="icon-sm" />
      </PaginationContent>
    </Pagination>

    <!-- 每页条数(移动端隐藏，可在列表设置中调整) -->
    <div class="hidden flex-wrap items-center gap-2 md:flex">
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
