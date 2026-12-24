<script setup lang="ts">
import { GripVertical, PanelLeftIcon, Plus, RotateCcw, X } from "@lucide/vue"
import { useSortable } from "@vueuse/integrations/useSortable"
import { useRoute } from "vue-router"

import ResponsiveDialog from "@app/core/components/custom/dialog/ResponsiveDialog.vue"
import useDevice from "@app/core/hooks/useDevice"
import useQuickActionsDialog from "@app/core/hooks/useQuickActionsDialog"
import useSettings from "@app/core/hooks/useSettings"
import useTheme from "@app/core/hooks/useTheme"
import {
  DEFAULT_QUICK_ACTIONS,
  QUICK_ACTION_CATALOG,
  getQuickActionDefinition,
  getQuickActionIcon,
  getQuickThemeModeIcon,
  getQuickThemeModeLabel,
  isQuickActionRouteActive,
  isQuickActionVisible,
  parseQuickActions,
  type QuickActionItem,
} from "@app/core/utils/quickActions"
import { Button } from "@shadcn/ui/button"
import { Separator } from "@shadcn/ui/separator"

import type Sortable from "sortablejs"

const { dialogOpen } = useQuickActionsDialog()
const { isWeb } = useDevice()
const route = useRoute()
const { themeMode, isDark } = useTheme()
const settings = useSettings()

/** 已添加的快捷按钮配置（顺序即右上角展示顺序，可被 useSortable 直接改写；仅保留当前端显示的动作） */
const items = ref<QuickActionItem[]>(
  parseQuickActions(settings.getValue("general.quickActions")).filter((item) => isQuickActionVisible(item.id, isWeb.value))
)

/** 尚未添加且当前端可添加的动作 */
const availableActions = computed(() =>
  QUICK_ACTION_CATALOG.filter((def) => isQuickActionVisible(def.id, isWeb.value) && !items.value.some((item) => item.id === def.id))
)

/** 已添加列表容器：Sortable 挂载目标 */
const listRef = ref<HTMLElement | null>(null)

/**
 * 持久化快捷按钮配置
 * @param next 新的配置列表
 */
const persist = (next: QuickActionItem[]) => {
  settings.setValue("general.quickActions", JSON.stringify(next))
}

// useSortable 会替换 items.value 完成排序，统一监听后回写设置项
watch(items, (next) => persist(next))

/**
 * Sortable 公共配置：强制使用指针事件 fallback
 * Tauri 桌面端（WebView2）默认开启原生文件拖放拦截，会吞掉 HTML5 拖拽事件，导致原生拖拽不生效
 * 改用 fallback 后不再依赖原生 DnD，Web / Android / Windows / Tauri 四端行为一致
 */
const SORTABLE_OPTIONS = {
  forceFallback: true,
  fallbackOnBody: true,
  fallbackTolerance: 4,
  animation: 180,
  ghostClass: "opacity-40",
  chosenClass: "quick-action-chosen",
  draggable: "[data-quick-item-id]",
} as const

/** 便捷按钮跨列表拖拽分组名（已添加 ← 可添加） */
const SORTABLE_GROUP = "quick-actions"

/**
 * 从「可添加」拖入「已添加」：按落点插入，随后由响应式数据重渲染
 * @param event Sortable 拖入事件
 */
const handleAddFromAvailable = (event: Sortable.SortableEvent) => {
  const id = event.item.dataset.quickItemId
  // 先移除 Sortable 直接插入到 DOM 的克隆节点，避免与 Vue 的虚拟 DOM 冲突
  event.item.remove()
  if (!id || !isQuickActionVisible(id, isWeb.value) || items.value.some((item) => item.id === id)) return
  const insertAt = Math.min(Math.max(event.newDraggableIndex ?? items.value.length, 0), items.value.length)
  const next = [...items.value]
  next.splice(insertAt, 0, { id })
  items.value = next
}

useSortable(listRef, items, {
  ...SORTABLE_OPTIONS,
  handle: "[data-drag-handle]",
  group: { name: SORTABLE_GROUP, pull: false, put: true },
  onAdd: handleAddFromAvailable,
  watchElement: true,
})

/**
 * 添加一个快捷按钮
 * @param id 动作 id
 */
const add = (id: string) => {
  if (!isQuickActionVisible(id, isWeb.value) || items.value.some((item) => item.id === id)) return
  items.value = [...items.value, { id }]
}

/**
 * 移除一个快捷按钮
 * @param id 动作 id
 */
const remove = (id: string) => {
  items.value = items.value.filter((item) => item.id !== id)
}

/** 当前端显示的默认快捷按钮（保持默认顺序） */
const defaultItems = computed<QuickActionItem[]>(() =>
  DEFAULT_QUICK_ACTIONS.filter((item) => isQuickActionVisible(item.id, isWeb.value)).map((item) => ({ ...item }))
)

/** 当前已添加列表是否与默认值一致 */
const isDefaultActions = computed(
  () => items.value.length === defaultItems.value.length && items.value.every((item, index) => item.id === defaultItems.value[index]?.id)
)

/** 重置为默认快捷按钮 */
const resetToDefault = () => {
  items.value = defaultItems.value.map((item) => ({ ...item }))
}

/**
 * 已添加项的描述文字
 * @param item 快捷按钮配置项
 */
const itemDescription = (item: QuickActionItem) => QUICK_ACTION_CATALOG.find((def) => def.id === item.id)?.description ?? ""

/** 预览区展示的快捷按钮（与顶栏一致：过滤当前端不显示的动作、夜间模式置灰背景图、当前页面对应的路由按钮置灰、日夜切换跟随当前主题图标） */
const previewItems = computed(() =>
  items.value
    .filter((item) => isQuickActionVisible(item.id, isWeb.value))
    .map((item) => {
      const label =
        item.id === "theme" ? `日夜切换（当前${getQuickThemeModeLabel(themeMode.value)}）` : (getQuickActionDefinition(item.id)?.label ?? item.id)
      const routeActive = isQuickActionRouteActive(item.id, route.path)
      return {
        item,
        icon: item.id === "theme" ? getQuickThemeModeIcon(themeMode.value) : getQuickActionIcon(item),
        label,
        title: routeActive ? `${label}（当前页面，可拖拽排序）` : `${label}（拖拽排序）`,
        disabled: (item.id === "background" && isDark.value) || routeActive,
      }
    })
)

/** 预览区按钮容器：支持直接拖拽调整顺序 */
const previewListRef = ref<HTMLElement | null>(null)

/** 可添加列表容器：支持将条目拖入「已添加」区域 */
const availableListRef = ref<HTMLElement | null>(null)

useSortable(availableListRef, availableActions, {
  ...SORTABLE_OPTIONS,
  handle: "[data-drag-handle]",
  group: { name: SORTABLE_GROUP, pull: true, put: false },
  // 可添加列表保持目录固定顺序，仅允许拖出到已添加区域
  sort: false,
  watchElement: true,
})

/** 预览区拖拽结束后，把可见按钮的新顺序映射回完整配置（保留当前端被隐藏项的原位置） */
const syncOrderFromPreview = () => {
  const ids = [...(previewListRef.value?.querySelectorAll<HTMLElement>("[data-preview-id]") ?? [])]
    .map((element) => element.dataset.previewId ?? "")
    .filter(Boolean)
  if (!ids.length) return
  const visible = new Set(ids)
  let cursor = 0
  const next = items.value.map((item) => (visible.has(item.id) ? { id: ids[cursor++]! } : item))
  if (cursor !== ids.length) return
  items.value = next
}

useSortable(previewListRef, items, {
  ...SORTABLE_OPTIONS,
  // 预览区条目使用 data-preview-id 而非 data-quick-item-id，需单独覆盖可拖拽选择器
  draggable: "[data-preview-id]",
  watchElement: true,
  onUpdate: syncOrderFromPreview,
})
</script>

<template>
  <ResponsiveDialog
    v-model:open="dialogOpen"
    title="便捷功能"
    description="选择并排序右上角显示的快捷按钮"
    dialog-class="sm:max-w-3xl"
    hide-mobile-footer
  >
    <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 text-left">
      <!-- 示例预览：展示当前已添加按钮在右上角的实际样式（仅图标） -->
      <section class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <p class="text-sm font-medium">示例预览</p>
          <p class="text-muted-foreground text-[11px]">右上角实际显示效果（可拖拽排序）</p>
        </div>
        <div class="border-border/70 bg-background/60 flex h-12 items-center justify-between gap-2 rounded-xl border px-3">
          <div class="flex min-w-0 items-center gap-2">
            <span class="-ml-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md">
              <PanelLeftIcon class="size-3.5" />
            </span>
            <Separator orientation="vertical" class="mr-1 data-[orientation=vertical]:h-4" />
            <span class="truncate text-sm">设置</span>
          </div>
          <div v-if="previewItems.length" ref="previewListRef" class="flex shrink-0 items-center gap-0.5 select-none">
            <span
              v-for="entry in previewItems"
              :key="entry.item.id"
              :data-preview-id="entry.item.id"
              class="inline-flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md transition-colors active:cursor-grabbing"
              :class="entry.disabled ? 'text-muted-foreground/40' : 'text-foreground'"
              :title="entry.title"
            >
              <component :is="entry.icon" class="size-3.5" />
            </span>
          </div>
          <span v-else class="text-muted-foreground shrink-0 text-[11px]">暂无快捷按钮</span>
        </div>
      </section>

      <!-- 已添加 / 可添加：桌面端左右两列，移动端上下堆叠 -->
      <div class="grid grid-cols-1 gap-5 md:items-start" :class="{ 'md:grid-cols-2 md:gap-4': availableActions.length }">
        <!-- 已添加：可拖拽排序、移除 -->
        <section class="flex min-w-0 flex-col gap-2">
          <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <p class="text-sm font-medium">已添加（{{ items.length }}）</p>
            <Button variant="ghost" size="sm" class="shrink-0" title="重置为默认快捷按钮" :disabled="isDefaultActions" @click="resetToDefault">
              <RotateCcw />
              重置
            </Button>
          </div>

          <div ref="listRef" class="flex flex-col gap-2">
            <div
              v-for="item in items"
              :key="item.id"
              :data-quick-item-id="item.id"
              class="border-border/70 bg-card flex items-center gap-3 rounded-xl border p-3 transition-shadow"
            >
              <button
                type="button"
                data-drag-handle
                class="text-muted-foreground hover:text-foreground hover:bg-muted/60 -ml-1 flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md transition-colors active:cursor-grabbing"
                aria-label="拖拽排序"
                title="拖拽排序"
              >
                <GripVertical class="size-4" />
              </button>
              <span class="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
                <component :is="getQuickActionIcon(item)" class="size-4" />
              </span>
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-medium">
                  {{ QUICK_ACTION_CATALOG.find((def) => def.id === item.id)?.label ?? item.id }}
                </p>
                <p class="text-muted-foreground truncate text-[11px]">{{ itemDescription(item) }}</p>
              </div>
              <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="移除" title="移除" @click="remove(item.id)">
                <X />
              </Button>
            </div>

            <div
              v-if="!items.length"
              class="border-border/60 text-muted-foreground flex flex-col items-center gap-1 rounded-xl border border-dashed px-3 py-8 text-xs"
            >
              暂未添加快捷按钮，右上角不会显示任何按钮
            </div>
          </div>
        </section>

        <!-- 可添加的功能：可拖入「已添加」区域添加 -->
        <section v-if="availableActions.length" class="flex min-w-0 flex-col gap-2">
          <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <p class="text-sm font-medium">可添加</p>
          </div>
          <div ref="availableListRef" class="flex flex-col gap-2">
            <div
              v-for="def in availableActions"
              :key="def.id"
              :data-quick-item-id="def.id"
              class="border-border/70 flex flex-wrap items-center gap-3 rounded-xl border p-3"
            >
              <button
                type="button"
                data-drag-handle
                class="text-muted-foreground hover:text-foreground hover:bg-muted/60 -ml-1 flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md transition-colors active:cursor-grabbing"
                aria-label="拖拽添加"
                title="拖拽添加到已添加"
              >
                <GripVertical class="size-4" />
              </button>
              <span class="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
                <component :is="def.icon" class="size-4" />
              </span>
              <div class="min-w-0 flex-1">
                <p class="text-sm font-medium">{{ def.label }}</p>
                <p class="text-muted-foreground text-[11px] leading-relaxed">{{ def.description }}</p>
              </div>
              <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="添加" title="添加" @click="add(def.id)">
                <Plus />
              </Button>
            </div>
          </div>
        </section>
      </div>

      <p class="text-muted-foreground text-[11px] leading-relaxed">
        「日夜切换」点击后会在日间、夜间、跟随系统三种模式之间循环切换；「切换背景图」在夜间模式下会自动置灰不可用；当前所在页面对应的路由按钮会自动置灰；「下载」仅网页端显示，「官网」仅程序端显示。全部移除后右上角不再显示快捷按钮。
      </p>
    </div>
  </ResponsiveDialog>
</template>

<style scoped>
/* SortableJS 的 chosenClass 只接受单个类名（classList token 不能含空格），这里用自定义类实现拖动高亮 */
.quick-action-chosen {
  box-shadow:
    0 0 0 2px color-mix(in oklab, var(--primary) 35%, transparent),
    0 1px 3px 0 rgb(0 0 0 / 0.1),
    0 1px 2px -1px rgb(0 0 0 / 0.1);
}
</style>
