<script setup lang="ts">
import RelativeTime from "@app/core/components/custom/display/RelativeTime.vue"
import { formatRoleTime, isValidRoleTime, RoleTimeFormat, type RoleTimeFormatType } from "@app/core/views/role/config"

defineProps({
  /** 原始时间字符串 */
  value: {
    type: String,
    default: "",
  },
  /** 显示格式 */
  format: {
    type: String as PropType<RoleTimeFormatType>,
    default: RoleTimeFormat.relative,
  },
})
</script>

<template>
  <span v-if="!value" class="text-muted-foreground">-</span>
  <RelativeTime v-else-if="format === RoleTimeFormat.relative && isValidRoleTime(value)" :datetime="value" />
  <span v-else-if="format === RoleTimeFormat.raw" class="font-mono text-xs">{{ formatRoleTime(value, format) }}</span>
  <span v-else class="whitespace-nowrap">{{ formatRoleTime(value, format) }}</span>
</template>
