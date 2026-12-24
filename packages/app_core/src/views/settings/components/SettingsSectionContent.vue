<script setup lang="ts">
import SettingsField from "@app/core/views/settings/components/SettingsField.vue"

import type { SettingsSectionConfig } from "@app/core/views/settings/types"

defineProps<{
  section: SettingsSectionConfig
}>()
</script>

<template>
  <!-- 字段与自定义区块的公共正文；桌面卡片与移动抽屉共用，不重复渲染分区标题 -->
  <div>
    <!-- 自定义区块前置：如 Live2D 下载源需排在字段之前 -->
    <div v-if="section.component && section.componentFirst" :class="{ 'border-b': section.fields?.length }">
      <component :is="section.component" v-bind="section.componentProps" />
    </div>

    <!-- 通用字段：schema 驱动渲染；前有自定义区块时首项保留上内边距，后有自定义区块时末项保留下内边距，避免行高被压扁 -->
    <div
      v-if="section.fields?.length"
      class="divide-y"
      :class="{
        '[&>:first-child]:pt-4!': section.component && section.componentFirst,
        '[&>:first-child]:pt-4! [&>:last-child]:pb-4!': section.component && !section.componentFirst,
      }"
    >
      <SettingsField v-for="field in section.fields" :key="field.key" :field="field" />
    </div>

    <!-- 自定义区块：公告 / 检查更新 / 关于 / Live2D 下载源管理等 -->
    <div v-if="section.component && !section.componentFirst" :class="{ 'border-t': section.fields?.length }">
      <component :is="section.component" v-bind="section.componentProps" />
    </div>
  </div>
</template>
