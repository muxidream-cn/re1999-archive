<script setup lang="ts">
import MobileDrawer from "@app/core/components/custom/drawer/MobileDrawer.vue"
import SettingsSectionContent from "@app/core/views/settings/components/SettingsSectionContent.vue"
import { getVisibleSections } from "@app/core/views/settings/config"
import { Card, CardContent } from "@shadcn/ui/card"

const open = defineModel<boolean>("open", { default: false })

/** 当前端的角色识别设置分区（推理配置、模型版本与资源文件夹） */
const recognitionSection = getVisibleSections().find((section) => section.id === "recognition") ?? null
</script>

<template>
  <MobileDrawer v-model:open="open" title="角色识别设置">
    <div class="settings-page p-4">
      <Card v-if="recognitionSection">
        <CardContent>
          <SettingsSectionContent :section="recognitionSection" />
        </CardContent>
      </Card>
    </div>
  </MobileDrawer>
</template>
