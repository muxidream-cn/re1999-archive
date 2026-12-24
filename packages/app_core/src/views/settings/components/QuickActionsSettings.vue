<script setup lang="ts">
import { ChevronRight } from "@lucide/vue"

import useQuickActionsDialog from "@app/core/hooks/useQuickActionsDialog"

const { openQuickActionsDialog } = useQuickActionsDialog()
</script>

<template>
  <button
    type="button"
    class="hover:bg-muted/40 -mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-4 rounded-md px-2 py-4 text-left transition-colors"
    @click="openQuickActionsDialog"
  >
    <span class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="text-sm font-medium">便捷功能</span>
      <span class="text-muted-foreground text-xs">修改右上角快捷按钮区域</span>
    </span>
    <ChevronRight class="text-muted-foreground size-4 shrink-0" />
  </button>
</template>
