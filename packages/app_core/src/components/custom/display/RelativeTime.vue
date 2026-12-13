<script setup lang="ts">
import "@github/relative-time-element"
import dayjs from "dayjs"

const props = defineProps({
  /** ISO 8601 时间字符串 */
  datetime: {
    type: String,
    required: true,
  },
  /** 语言，影响相对时间的本地化文案 */
  lang: {
    type: String,
    default: "zh-CN",
  },
  /** 展示格式：relative / datetime / duration / ago / micro / auto */
  format: {
    type: String,
    default: "relative",
  },
})

/**
 * 是否已确认该自定义元素不可用
 * - 模块级共享：某次挂载失败后其余实例直接走兜底，不再重复抛错与打日志
 */
let relativeTimeUnavailable = false

/** 承载自定义元素的容器 */
const hostRef = ref<HTMLSpanElement | null>(null)
/** 自定义元素不可用时的兜底文本 */
const fallbackText = ref("")

/** 生成兜底文本(绝对时间) */
const buildFallback = (): string => {
  const time = dayjs(props.datetime)
  return time.isValid() ? time.format("YYYY-MM-DD HH:mm:ss") : props.datetime
}

/**
 * 创建并挂载 <relative-time>
 * - 自定义元素在 connectedCallback 中同步执行内部渲染，异常会直冲 Vue 的 patch 流程，
 *   因此这里手动挂载并用 try/catch 隔离，失败时回退为绝对时间文本
 */
const render = () => {
  if (relativeTimeUnavailable) {
    fallbackText.value = buildFallback()
    return
  }

  if (typeof customElements === "undefined" || !customElements.get("relative-time")) {
    relativeTimeUnavailable = true
    fallbackText.value = buildFallback()
    return
  }

  const host = hostRef.value
  if (!host) return

  host.textContent = ""
  fallbackText.value = ""

  try {
    const element = document.createElement("relative-time")
    element.setAttribute("datetime", props.datetime)
    element.setAttribute("lang", props.lang)
    element.setAttribute("format", props.format)
    // 元素默认会给非 datetime 格式加「on 」前缀，中文场景下不需要
    element.setAttribute("prefix", "")
    host.appendChild(element)
  } catch (error) {
    relativeTimeUnavailable = true
    host.textContent = ""
    fallbackText.value = buildFallback()
    console.error("relative-time 渲染失败，已回退为绝对时间", error)
  }
}

onMounted(render)

watch(
  () => [props.datetime, props.lang, props.format],
  () => render()
)
</script>

<template>
  <span v-if="fallbackText" class="whitespace-nowrap">{{ fallbackText }}</span>
  <span v-else ref="hostRef" class="whitespace-nowrap" />
</template>
