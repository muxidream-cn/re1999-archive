<script setup lang="ts">
import useDevice from "@app/core/hooks/useDevice"
import SettingsDesktopPage from "@app/core/views/settings/components/SettingsDesktopPage.vue"
import SettingsMobilePage from "@app/core/views/settings/components/SettingsMobilePage.vue"

const { isMobile } = useDevice()
</script>

<template>
  <!-- 移动端单独分层，避免滚动锚点和查询参数同步在抽屉布局里互相干扰 -->
  <SettingsMobilePage v-if="isMobile" />
  <SettingsDesktopPage v-else />
</template>
