<script setup lang="ts">
import { Settings2 } from "@lucide/vue"

import { useLive2DSourceStore } from "@app/core/stores/useLive2DSourceStore"
import Live2DSourceManagerDialog from "@app/core/views/live2d/components/Live2DSourceManagerDialog.vue"
import { Button } from "@shadcn/ui/button"
import { Label } from "@shadcn/ui/label"

const sourceStore = useLive2DSourceStore()
const open = ref(false)
</script>

<template>
  <div class="flex items-center justify-between gap-6 py-4">
    <div class="flex min-w-0 flex-col gap-1">
      <Label class="text-sm">GitHub 下载源</Label>
      <p class="text-muted-foreground text-xs">管理 Live2D 模型的仓库源，已保存 {{ sourceStore.sources.length }} 个</p>
    </div>
    <Button variant="outline" size="sm" class="shrink-0" @click="open = true">
      <Settings2 class="size-3.5" />
      管理下载源
    </Button>
  </div>

  <Live2DSourceManagerDialog v-model:open="open" />
</template>
