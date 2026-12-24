<script setup lang="ts">
import SettingsSectionContent from "@app/core/views/settings/components/SettingsSectionContent.vue"
import { Card, CardContent, CardHeader, CardTitle } from "@shadcn/ui/card"

import type { SettingsSectionConfig } from "@app/core/views/settings/types"

defineProps<{
  section: SettingsSectionConfig
}>()
</script>

<template>
  <!-- id 作为锚点，scroll-mt 预留滚动定位的顶部余量 -->
  <div :id="section.id" class="scroll-mt-4">
    <Card>
      <CardHeader>
        <CardTitle class="flex items-center gap-2 text-lg">
          <component :is="section.icon" v-if="section.icon" class="text-muted-foreground h-4 w-4" />
          <span>{{ section.title }}</span>
        </CardTitle>
      </CardHeader>

      <CardContent>
        <SettingsSectionContent :section="section" />
      </CardContent>
    </Card>
  </div>
</template>
