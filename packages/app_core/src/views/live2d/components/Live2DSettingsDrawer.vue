<script setup lang="ts">
import MobileDrawer from "@app/core/components/custom/drawer/MobileDrawer.vue"
import SettingsSectionContent from "@app/core/views/settings/components/SettingsSectionContent.vue"
import { getVisibleSections } from "@app/core/views/settings/config"
import { Card, CardContent } from "@shadcn/ui/card"

const open = defineModel<boolean>("open", { default: false })

/** 当前端的 Live2D 设置分区（资源文件夹、本地/GitHub 模型管理、缓存与桌宠设置） */
const live2dSection = getVisibleSections().find((section) => section.id === "live2d") ?? null
</script>

<template>
  <MobileDrawer v-model:open="open" title="Live2D 设置">
    <div class="settings-page p-4">
      <Card v-if="live2dSection">
        <CardContent>
          <SettingsSectionContent :section="live2dSection" />
        </CardContent>
      </Card>
    </div>
  </MobileDrawer>
</template>
