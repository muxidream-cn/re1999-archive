<script setup lang="ts">
import { FolderOpen, Globe, Settings2 } from "@lucide/vue"

import { Button } from "@shadcn/ui/button"

const emit = defineEmits<{
  (event: "open-source"): void
  (event: "open-local"): void
}>()
</script>

<template>
  <div class="border-border/60 bg-card/60 flex w-full flex-col gap-3 rounded-xl border p-4 text-left">
    <div class="flex items-start gap-2">
      <div class="bg-primary/15 text-primary flex size-8 shrink-0 items-center justify-center rounded-lg">
        <Globe class="size-4" />
      </div>
      <div class="min-w-0 flex-1">
        <p class="text-sm font-medium">浏览器模型来源</p>
        <p class="text-muted-foreground text-xs leading-relaxed">
          「管理源」添加并选择 GitHub 模型源，刷新远程列表后按需下载到浏览器本地存储；「管理本地」导入本地文件夹、删除模型并查看本地库占用。
        </p>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <Button size="sm" @click="emit('open-source')">
        <Settings2 class="size-3.5" />
        管理模型源
      </Button>
      <Button variant="outline" size="sm" @click="emit('open-local')">
        <FolderOpen class="size-3.5" />
        管理本地
      </Button>
      <span class="text-muted-foreground text-[11px]">默认不请求 GitHub；远程角色列表缓存 1 天，点击刷新才更新</span>
    </div>
  </div>
</template>
