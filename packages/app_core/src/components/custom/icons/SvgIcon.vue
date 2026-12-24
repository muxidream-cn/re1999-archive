<script setup lang="ts">
// 通用 SVG 图标组件：通过 <use> 引用 vite-plugin-svg-icons-ng 注入到页面的 symbol
// 图标源文件位于 packages/shared-assets/icons，使用 currentColor 填充以继承主题色
defineOptions({ name: "SvgIcon" })

const props = withDefaults(
  defineProps<{
    /** 图标名称（对应 packages/shared-assets/icons 下的文件名，不含扩展名） */
    name: string
    /** 图标颜色，默认继承父级文本颜色 */
    color?: string
  }>(),
  { color: "currentColor" }
)

/** 与 vite 配置中的 symbolId（icon-[dir]-[name]）保持一致的 symbol id */
const symbolId = computed(() => `icon-${props.name.replace(/\//g, "-")}`)
</script>

<template>
  <svg class="custom-svg-icon" width="1em" height="1em" fill="none" aria-hidden="true" :style="{ color: props.color }">
    <use :href="`#${symbolId}`" :xlink:href="`#${symbolId}`" />
  </svg>
</template>

<style scoped>
.custom-svg-icon {
  display: inline-block;
  flex-shrink: 0;
  vertical-align: middle;
}
</style>
