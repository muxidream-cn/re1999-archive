<script setup lang="ts">
import { BookOpen, Pencil, SearchX, Trash2 } from "@lucide/vue"

import { RoleManageItem } from "@app/core/apis/role/type"
import useVirtualRows from "@app/core/hooks/useVirtualRows"
import {
  getRoleStatusMeta,
  ROLE_ACTION_COLUMN_KEY,
  ROLE_ACTION_COLUMN_WIDTH,
  ROLE_COLUMNS,
  ROLE_COLUMN_WIDTHS,
  ROLE_TAG_GAP,
  RoleTimeFormat,
  type RoleColumnKey,
  type RoleTimeFormatType,
  splitRoleTags,
} from "@app/core/views/role/config"

import RoleTime from "./RoleTime.vue"
import RoleWikiDialog from "./RoleWikiDialog.vue"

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
  /** 可见列的 key 列表(含操作列) */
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

/** wiki 二次确认弹窗开关 */
const wikiOpen = ref(false)
/** 待打开词条的角色 */
const wikiRole = ref<RoleManageItem | null>(null)

/**
 * 打开某行的 wiki 二次确认
 * @param role 角色
 */
const openWiki = (role: RoleManageItem) => {
  wikiRole.value = role
  wikiOpen.value = true
}

/** 固定行高，保证窗口化计算稳定 */
const ROW_HEIGHT = 48
/** 加载占位行数 */
const SKELETON_ROWS = 6
/** 标签单元格左右内边距合计(px)，对应 px-2 */
const TAGS_CELL_PADDING = 16

const { containerRef, visibleRows, padTop, padBottom, scrollToTop } = useVirtualRows(() => props.list, { itemHeight: ROW_HEIGHT })

/** 数据列(不含操作列) */
const dataColumns = computed(() =>
  ROLE_COLUMNS.filter((column) => column.key !== ROLE_ACTION_COLUMN_KEY && props.visibleColumnKeys.includes(column.key))
)

/** 是否展示操作列(操作列同样受列显隐控制) */
const showActions = computed(() => props.visibleColumnKeys.includes(ROLE_ACTION_COLUMN_KEY))

/** 合计列数(可见数据列 + 操作列)，空状态与占位行使用 */
const columnCount = computed(() => dataColumns.value.length + (showActions.value ? 1 : 0))

/**
 * 各列宽度(px)，"auto" 表示由浏览器分配剩余宽度
 * - 固定布局下其它列宽不再随标签长度抖动，只有标签列吃掉剩余空间
 */
const columnWidths = computed<Array<{ key: string; width: number | "auto" }>>(() => {
  const list = dataColumns.value.map((column) => ({ key: column.key as string, width: ROLE_COLUMN_WIDTHS[column.key] }))
  if (showActions.value) list.push({ key: ROLE_ACTION_COLUMN_KEY, width: ROLE_ACTION_COLUMN_WIDTH })
  return list
})

// ---------------------------------------------------------------- 标签列自适应

/** 标签列可用内容宽度(px)，0 表示尚未测量 */
const tagsCellWidth = ref(0)
/** 每行可显示的标签数量(未测量到的行先全部渲染，由 overflow-hidden 兜底) */
const tagCounts = ref<Record<number, number>>({})
/** 徽标宽度缓存(标签文本与 "+N" 共用，样式由参照徽标保证一致) */
const badgeWidthCache = new Map<string, number>()
/** 测量参照徽标的宿主元素 */
const measureHostRef = ref<HTMLElement | null>(null)

/**
 * 取参照徽标元素
 */
const measureBadge = () => measureHostRef.value?.querySelector<HTMLElement>("[data-measure-badge]") ?? null

/**
 * 测量一段文本渲染为徽标后的宽度(结果缓存，避免重复布局读取)
 * @param text 徽标文本
 */
const measureBadgeWidth = (text: string) => {
  const cached = badgeWidthCache.get(text)
  if (cached !== undefined) return cached

  const element = measureBadge()
  if (!element) return 0

  const previous = element.textContent
  element.textContent = text
  const width = element.getBoundingClientRect().width
  element.textContent = previous ?? ""
  if (width > 0) badgeWidthCache.set(text, width)
  return width
}

/**
 * 计算在给定宽度下某行能显示多少个标签(放不下的用 +N 表示)
 * @param tags 该行全部标签
 * @param available 可用内容宽度(px)
 */
const fitTagCount = (tags: string[], available: number) => {
  if (!tags.length) return 0
  // 尚未测量到宽度时先全部渲染，避免首帧全部变成 "+N"
  if (available <= 0) return tags.length

  const widths = tags.map((tag) => measureBadgeWidth(tag))
  const total = widths.reduce((acc, width, index) => acc + (index ? ROLE_TAG_GAP : 0) + width, 0)
  if (total <= available) return tags.length

  // 需要留出 "+N" 的位置，逐个试探
  let used = 0
  let count = 0
  for (const width of widths) {
    const next = used + (count ? ROLE_TAG_GAP : 0) + width
    const overflowWidth = measureBadgeWidth(`+${tags.length - count - 1}`)
    if (next + ROLE_TAG_GAP + overflowWidth > available) break
    used = next
    count++
  }
  return count
}

/**
 * 重新计算当前渲染行的标签可显示数量
 * - 仅写入有变化的结果，避免"渲染→测量→再渲染"死循环
 */
const recalcTagCounts = () => {
  const header = containerRef.value?.querySelector<HTMLElement>('[data-column-key="tags"]')
  tagsCellWidth.value = header ? Math.max(0, header.clientWidth - TAGS_CELL_PADDING) : 0
  if (!tagsCellWidth.value) return

  const next: Record<number, number> = {}
  for (const row of visibleRows.value) {
    next[row.data.id] = fitTagCount(splitRoleTags(row.data.tags), tagsCellWidth.value)
  }

  const keys = Object.keys(next)
  const changed = keys.length !== Object.keys(tagCounts.value).length || keys.some((key) => tagCounts.value[Number(key)] !== next[Number(key)])
  if (changed) tagCounts.value = next
}

/** 测量帧句柄(同一帧内多次变更只测量一次) */
let measureFrame = 0

/** 安排一次标签测量(等 DOM 更新完毕后在下一帧执行) */
const scheduleTagMeasure = () => {
  cancelAnimationFrame(measureFrame)
  void nextTick(() => {
    measureFrame = requestAnimationFrame(recalcTagCounts)
  })
}

/**
 * 某行的全部标签
 * @param item 角色
 */
const rowTags = (item: RoleManageItem) => splitRoleTags(item.tags)

/**
 * 某行当前应展示的标签
 * @param item 角色
 */
const visibleTags = (item: RoleManageItem) => rowTags(item).slice(0, tagCounts.value[item.id] ?? Number.MAX_SAFE_INTEGER)

/**
 * 某行被折叠的标签数量
 * @param item 角色
 */
const hiddenTagCount = (item: RoleManageItem) => Math.max(0, rowTags(item).length - visibleTags(item).length)

/** 容器尺寸观察器 */
let resizeObserver: ResizeObserver | null = null

onMounted(() => {
  scheduleTagMeasure()
  const element = containerRef.value
  if (!element || typeof ResizeObserver === "undefined") return
  // 容器或列宽变化(窗口缩放、侧边栏收起、列显隐)后重新测量
  resizeObserver = new ResizeObserver(() => scheduleTagMeasure())
  resizeObserver.observe(element)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(measureFrame)
  resizeObserver?.disconnect()
  resizeObserver = null
})

watch([visibleRows, () => props.visibleColumnKeys], scheduleTagMeasure)

defineExpose({ scrollToTop })
</script>

<template>
  <div class="relative h-full min-h-0">
    <div ref="containerRef" class="h-full overflow-auto">
      <table class="w-full table-fixed caption-bottom text-sm">
        <colgroup>
          <col v-for="item in columnWidths" :key="item.key" :style="item.width === 'auto' ? undefined : { width: `${item.width}px` }" />
        </colgroup>
        <TableHeader class="bg-card sticky top-0 z-10">
          <TableRow class="hover:bg-transparent">
            <TableHead
              v-for="(column, index) in dataColumns"
              :key="column.key"
              class="h-10 px-2"
              :class="{ 'pr-9': !showActions && index === dataColumns.length - 1 }"
              :data-column-key="column.key"
            >
              {{ column.label }}
            </TableHead>
            <TableHead v-if="showActions" class="h-10 px-2 pr-9">操作</TableHead>
          </TableRow>
        </TableHeader>

        <TableBody>
          <!-- 加载态 -->
          <template v-if="isLoading">
            <TableRow v-for="row in SKELETON_ROWS" :key="`skeleton-${row}`" class="hover:bg-transparent" :style="{ height: `${ROW_HEIGHT}px` }">
              <TableCell v-for="col in columnCount" :key="`skeleton-cell-${col}`" class="px-2">
                <Skeleton class="h-4 w-full" />
              </TableCell>
            </TableRow>
          </template>

          <!-- 空状态 -->
          <TableEmpty v-else-if="!list.length" :colspan="columnCount">
            <div class="flex flex-col items-center gap-3 py-6">
              <SearchX class="text-muted-foreground size-8" />
              <p class="text-muted-foreground text-sm">{{ hasActiveFilter ? "没有符合筛选条件的角色" : "暂无角色信息" }}</p>
              <Button v-if="hasActiveFilter" variant="outline" @click="emit('reset')">清空筛选</Button>
            </div>
          </TableEmpty>

          <!-- 虚拟滚动占位与数据行 -->
          <template v-else>
            <TableRow v-if="padTop > 0" aria-hidden="true" class="hover:bg-transparent">
              <TableCell :colspan="columnCount" class="p-0" :style="{ height: `${padTop}px` }" />
            </TableRow>

            <TableRow
              v-for="row in visibleRows"
              :key="row.data.id"
              class="hover:bg-muted/50 cursor-pointer transition-colors"
              :style="{ height: `${ROW_HEIGHT}px` }"
              @click="emit('open', row.data)"
            >
              <TableCell v-for="column in dataColumns" :key="column.key" class="truncate px-2 whitespace-nowrap">
                <span v-if="column.key === 'id'" class="text-muted-foreground font-mono">{{ row.data.id }}</span>
                <span v-else-if="column.key === 'name'" class="font-medium">{{ row.data.name }}</span>
                <span v-else-if="column.key === 'camp'">{{ row.data.camp }}</span>
                <span v-else-if="column.key === 'race'">{{ row.data.race }}</span>
                <div v-else-if="column.key === 'tags'" class="flex min-w-0 items-center gap-1 overflow-hidden">
                  <Badge v-for="tag in visibleTags(row.data)" :key="tag" variant="secondary" class="font-normal">{{ tag }}</Badge>
                  <Badge v-if="hiddenTagCount(row.data) > 0" variant="outline" :title="row.data.tags" class="text-muted-foreground">
                    +{{ hiddenTagCount(row.data) }}
                  </Badge>
                  <span v-if="!row.data.tags?.trim()" class="text-muted-foreground text-xs">-</span>
                </div>
                <Badge
                  v-else-if="column.key === 'status'"
                  variant="outline"
                  :class="getRoleStatusMeta(row.data.status).badgeClass"
                  :title="getRoleStatusMeta(row.data.status).description"
                >
                  {{ getRoleStatusMeta(row.data.status).label }}
                </Badge>
                <RoleTime v-else-if="column.key === 'created_time'" :value="row.data.created_time" :format="timeFormat" />
                <RoleTime v-else-if="column.key === 'updated_time'" :value="row.data.updated_time" :format="timeFormat" />
              </TableCell>

              <TableCell v-if="showActions" class="px-2">
                <div class="flex items-center gap-1">
                  <Button variant="ghost" size="icon-sm" title="在浏览器中打开灰机 wiki 词条" @click.stop="openWiki(row.data)">
                    <BookOpen />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    :disabled="!getRoleStatusMeta(row.data.status).canEdit"
                    :title="getRoleStatusMeta(row.data.status).canEdit ? '编辑角色' : getRoleStatusMeta(row.data.status).description"
                    @click.stop="emit('edit', row.data)"
                  >
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    class="text-destructive hover:text-destructive"
                    :disabled="!getRoleStatusMeta(row.data.status).canDelete"
                    :title="getRoleStatusMeta(row.data.status).canDelete ? '删除角色' : getRoleStatusMeta(row.data.status).description"
                    @click.stop="emit('delete', row.data)"
                  >
                    <Trash2 />
                  </Button>
                </div>
              </TableCell>
            </TableRow>

            <TableRow v-if="padBottom > 0" aria-hidden="true" class="hover:bg-transparent">
              <TableCell :colspan="columnCount" class="p-0" :style="{ height: `${padBottom}px` }" />
            </TableRow>
          </template>
        </TableBody>
      </table>
    </div>

    <!-- 列表设置入口：固定在表头右上角，横向滚动与隐藏操作列后依然可见 -->
    <div class="pointer-events-none absolute top-0 right-2 z-20 flex h-10 items-center pr-1">
      <div class="bg-card pointer-events-auto rounded-md">
        <slot name="settings" />
      </div>
    </div>

    <!-- 标签宽度测量参照(不可见但不脱离布局，保证测量准确) -->
    <div ref="measureHostRef" aria-hidden="true" class="pointer-events-none invisible absolute top-0 left-0 text-sm">
      <Badge data-measure-badge variant="secondary" class="font-normal" />
    </div>

    <!-- 打开灰机 WIKI 的二次确认(与详情抽屉共用) -->
    <RoleWikiDialog v-model:open="wikiOpen" :role="wikiRole" />
  </div>
</template>
