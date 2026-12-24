<script setup lang="ts">
import { CircleAlert, FolderOpen, Info, Loader, RefreshCcw, Trash2 } from "@lucide/vue"

import ResponsiveDialog from "@app/core/components/custom/dialog/ResponsiveDialog.vue"
import useWebLive2DLocalLibrary from "@app/core/hooks/useWebLive2DLocalLibrary"
import { Alert, AlertDescription, AlertTitle } from "@shadcn/ui/alert"
import { Button } from "@shadcn/ui/button"

const open = defineModel<boolean>("open", { default: false })
const emit = defineEmits<{
  (event: "changed"): void
}>()

const {
  importSource,
  models,
  loadingModels,
  listError,
  importing,
  reloading,
  deletingModel,
  actionError,
  refresh,
  importLocal,
  reloadLocal,
  deleteModel,
} = useWebLive2DLocalLibrary({ autoLoad: false })

const busy = computed(() => importing.value || reloading.value)

const handleImport = async () => {
  const changed = await importLocal()
  if (changed) emit("changed")
}

const handleReload = async () => {
  const changed = await reloadLocal()
  if (changed) emit("changed")
}

const handleDelete = async (modelPath: string) => {
  const changed = await deleteModel(modelPath)
  if (changed) emit("changed")
}

watch(open, (visible) => {
  if (visible) void refresh()
})
</script>

<template>
  <ResponsiveDialog
    v-model:open="open"
    title="管理本地 Live2D 模型"
    :description="`当前导入来源：${importSource || '未导入本地文件夹'}`"
    dialog-class="border-border/60 bg-card/95 backdrop-blur-2xl sm:max-w-[560px]"
    footer-class="border-border/60 bg-card/80 border-t px-5 py-3"
    hide-mobile-footer
  >
    <template #header>
      <div class="border-border/60 from-primary/15 via-card/90 to-card/95 border-b bg-gradient-to-br px-5 py-4">
        <div class="flex items-start gap-3 text-left">
          <div class="bg-primary/15 text-primary ring-primary/25 flex size-10 shrink-0 items-center justify-center rounded-xl ring-1">
            <FolderOpen class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex flex-col gap-1.5">
              <div class="text-base font-semibold tracking-tight">管理本地 Live2D 模型</div>
              <p class="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs leading-relaxed">
                <span class="shrink-0">当前导入来源：</span>
                <code class="bg-muted/50 min-w-0 truncate rounded px-1.5 py-0.5 font-mono" :title="importSource">
                  {{ importSource || "未导入本地文件夹" }}
                </code>
              </p>
            </div>
          </div>
        </div>
      </div>
    </template>

    <div class="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto px-5 py-4">
      <div class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <Button size="sm" :disabled="busy" @click="handleImport">
            <Loader v-if="importing" class="size-3.5 animate-spin" />
            <FolderOpen v-else class="size-3.5" />
            {{ importing ? "正在导入..." : "导入" }}
          </Button>
          <Button variant="outline" size="sm" title="重新读取上次导入的本地文件夹并刷新本地库" :disabled="busy" @click="handleReload">
            <Loader v-if="reloading" class="size-3.5 animate-spin" />
            <RefreshCcw v-else class="size-3.5" />
            {{ reloading ? "加载中..." : "重载" }}
          </Button>
        </div>

        <div class="border-border/60 bg-muted/20 flex flex-col gap-1.5 rounded-xl border px-3 py-2.5 text-[11px] leading-relaxed">
          <p class="text-foreground/90 flex items-center gap-1.5 font-medium">
            <Info class="text-primary size-3.5 shrink-0" />
            导入说明
          </p>
          <ul class="text-muted-foreground flex list-disc flex-col gap-1 pl-5">
            <li>选择模型文件夹的上层文件夹可一次导入全部模型；选择单个模型文件夹则只导入该模型。</li>
            <li>导入新目录会整体替换现有本地库。</li>
            <li>删除操作仅清除浏览器本地缓存，不会修改磁盘上的原始文件。</li>
            <li>「重载」需浏览器保留目录授权；若未授权或浏览器不支持，会提示重新选择文件夹。</li>
          </ul>
        </div>

        <Alert v-if="actionError || listError" variant="destructive" class="bg-destructive/5">
          <CircleAlert />
          <AlertTitle class="text-xs">{{ actionError ? "操作失败" : "读取失败" }}</AlertTitle>
          <AlertDescription class="text-[11px] leading-relaxed break-words">{{ actionError || listError }}</AlertDescription>
        </Alert>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <p class="text-muted-foreground text-[11px]">本地模型</p>
            <span class="text-muted-foreground font-mono text-[11px]">{{ loadingModels ? "加载中…" : `${models.length} 个` }}</span>
          </div>

          <div
            v-if="loadingModels && !models.length"
            class="border-border/60 bg-background/30 text-muted-foreground flex h-32 items-center justify-center gap-2 rounded-lg border text-xs"
          >
            <Loader class="size-4 animate-spin" />
            正在读取本地模型…
          </div>
          <div
            v-else-if="models.length"
            class="border-border/60 divide-border/50 bg-background/30 max-h-60 divide-y overflow-y-auto rounded-lg border"
          >
            <div v-for="model in models" :key="model" class="flex items-center justify-between gap-2 px-2.5 py-1.5">
              <span class="min-w-0 truncate font-mono text-xs" :title="model">{{ model }}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                class="hover:text-destructive shrink-0 text-red-500"
                title="删除本地模型"
                :aria-label="`删除本地模型 ${model}`"
                :disabled="Boolean(deletingModel) || busy"
                @click="handleDelete(model)"
              >
                <Loader v-if="deletingModel === model" class="size-3.5 animate-spin" />
                <Trash2 v-else class="size-3.5" />
              </Button>
            </div>
          </div>
          <div
            v-else
            class="border-border/60 bg-background/30 text-muted-foreground flex h-28 flex-col items-center justify-center gap-1 rounded-lg border text-center text-xs"
          >
            <FolderOpen class="size-5" />
            <p>尚未导入本地模型</p>
          </div>
        </div>
      </div>
    </div>
  </ResponsiveDialog>
</template>
