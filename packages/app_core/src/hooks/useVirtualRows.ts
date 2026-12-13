import { useElementSize, useScroll } from "@vueuse/core"

/** 虚拟滚动配置 */
export interface UseVirtualRowsOptions {
  /** 固定行高(px) */
  itemHeight: MaybeRefOrGetter<number>
  /** 视口外额外渲染的行数 */
  overscan?: MaybeRefOrGetter<number>
}

/** 可见行 */
export interface VirtualRow<T> {
  /** 原始数据 */
  data: T
  /** 在完整列表中的索引 */
  index: number
}

/** 默认 overscan */
const DEFAULT_OVERSCAN = 6

/**
 * 固定行高的列表窗口化(虚拟滚动)
 * - 只负责计算可见区间与占位高度，表格用占位行、卡片用绝对定位各自套用
 * - source / itemHeight 支持 MaybeRefOrGetter，内部用 toValue 归一化
 * @param source 完整数据源(已筛选/已分页)
 * @param options 行高与缓冲行数
 */
export default function useVirtualRows<T>(source: MaybeRefOrGetter<T[]>, options: UseVirtualRowsOptions) {
  /** 滚动容器 */
  const containerRef = ref<HTMLElement | null>(null)

  const { y: scrollTop } = useScroll(containerRef)
  const { height: viewportHeight } = useElementSize(containerRef)

  const itemHeight = computed(() => Math.max(1, toValue(options.itemHeight)))
  const overscan = computed(() => Math.max(0, toValue(options.overscan ?? DEFAULT_OVERSCAN)))

  /** 数据总量 */
  const total = computed(() => toValue(source).length)
  /** 全部行占位总高度 */
  const totalHeight = computed(() => total.value * itemHeight.value)

  /** 可见区间起点 */
  const startIndex = computed(() => Math.max(0, Math.floor(scrollTop.value / itemHeight.value) - overscan.value))
  /** 可见行数量 */
  const visibleCount = computed(() => Math.ceil(viewportHeight.value / itemHeight.value) + overscan.value * 2 + 1)
  /** 可见区间终点(不包含) */
  const endIndex = computed(() => Math.min(total.value, startIndex.value + visibleCount.value))

  /** 需要渲染的行 */
  const visibleRows = computed<VirtualRow<T>[]>(() => {
    const list = toValue(source)
    const rows: VirtualRow<T>[] = []
    for (let index = startIndex.value; index < endIndex.value; index++) {
      rows.push({ data: list[index], index })
    }
    return rows
  })

  /** 顶部占位高度 */
  const padTop = computed(() => startIndex.value * itemHeight.value)
  /** 底部占位高度 */
  const padBottom = computed(() => Math.max(0, (total.value - endIndex.value) * itemHeight.value))

  /**
   * 某一行相对容器顶部的偏移量(卡片绝对定位用)
   * @param index 行索引
   */
  const offsetOf = (index: number) => index * itemHeight.value

  /** 回到顶部 */
  const scrollToTop = () => {
    const element = containerRef.value
    if (element) element.scrollTop = 0
  }

  // 数据总量收缩(切换页码/筛选)后修正越界的滚动位置，避免停留在空白区域
  watch(total, () => {
    const element = containerRef.value
    if (!element) return
    const maxScrollTop = Math.max(0, total.value * itemHeight.value - element.clientHeight)
    if (element.scrollTop > maxScrollTop) element.scrollTop = maxScrollTop
  })

  return {
    containerRef,
    total,
    totalHeight,
    visibleRows,
    padTop,
    padBottom,
    offsetOf,
    scrollToTop,
    startIndex,
    endIndex,
    itemHeight,
  }
}
