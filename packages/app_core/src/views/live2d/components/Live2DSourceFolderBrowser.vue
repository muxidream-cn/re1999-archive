<script setup lang="ts">
import { ChevronRight, CircleAlert, Folder, FolderOpen, Loader, RefreshCcw } from "@lucide/vue"

import { getLive2DAdapter, type GithubDirectoryEntry } from "@app/core/adapters/live2d"
import { Button } from "@shadcn/ui/button"

const props = defineProps<{
  owner: string
  repo: string
  reference: string
}>()

const path = defineModel<string>("path", { default: "" })
const adapter = getLive2DAdapter()

const entries = ref<GithubDirectoryEntry[]>([])
const loading = ref(false)
const error = ref("")
let requestSeed = 0

interface BreadcrumbItem {
  label: string
  path: string
}

const breadcrumbs = computed<BreadcrumbItem[]>(() => {
  const items: BreadcrumbItem[] = [{ label: "仓库根目录", path: "" }]
  const normalized = path.value.trim().replace(/^\/+|\/+$/g, "")
  if (!normalized) return items
  const segments = normalized.split("/").filter(Boolean)
  let current = ""
  for (const segment of segments) {
    current = current ? `${current}/${segment}` : segment
    items.push({ label: segment, path: current })
  }
  return items
})

const loadDirectories = async () => {
  const seed = ++requestSeed
  loading.value = true
  error.value = ""
  try {
    const listing = await adapter.listGithubDirectories(props.owner, props.repo, props.reference, path.value)
    if (seed !== requestSeed) return
    entries.value = listing.entries
    if (listing.path !== path.value) path.value = listing.path
  } catch (loadError) {
    if (seed !== requestSeed) return
    entries.value = []
    error.value = loadError instanceof Error ? loadError.message : String(loadError)
    console.error("浏览 GitHub 仓库目录失败:", loadError)
  } finally {
    if (seed === requestSeed) loading.value = false
  }
}

const openDirectory = (nextPath: string) => {
  if (loading.value) return
  path.value = nextPath
}

watch(
  () => [props.owner, props.repo, props.reference, path.value] as const,
  () => {
    void loadDirectories()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  requestSeed += 1
})
</script>

<template>
  <div class="border-border/60 bg-background/30 flex flex-col gap-2 rounded-xl border p-3">
    <div class="flex flex-wrap items-center gap-1 text-[11px]">
      <template v-for="(item, index) in breadcrumbs" :key="item.path || 'root'">
        <ChevronRight v-if="index > 0" class="text-muted-foreground size-3 shrink-0" />
        <button
          type="button"
          class="max-w-36 truncate rounded px-1.5 py-0.5 font-mono transition-colors"
          :class="index === breadcrumbs.length - 1 ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground'"
          :title="item.path || '仓库根目录'"
          :disabled="loading"
          @click="openDirectory(item.path)"
        >
          {{ item.label }}
        </button>
      </template>
    </div>

    <div class="flex items-center justify-between gap-2">
      <p class="text-muted-foreground truncate font-mono text-[11px]" :title="path || '/'">当前文件夹：{{ path || "仓库根目录" }}</p>
      <Button variant="ghost" size="icon-sm" aria-label="刷新目录" :disabled="loading" @click="loadDirectories">
        <RefreshCcw class="size-3.5" :class="{ 'animate-spin': loading }" />
      </Button>
    </div>

    <div v-if="loading" class="border-border/50 bg-card/30 flex h-44 flex-col items-center justify-center gap-2 rounded-lg border">
      <Loader class="text-primary size-5 animate-spin" />
      <span class="text-muted-foreground text-xs">正在读取仓库目录…</span>
    </div>

    <div
      v-else-if="error"
      class="border-destructive/30 bg-destructive/5 flex h-44 flex-col items-center justify-center gap-2 rounded-lg border px-4 text-center"
    >
      <CircleAlert class="text-destructive size-5" />
      <p class="text-destructive max-w-full text-[11px] break-words">{{ error }}</p>
      <Button variant="outline" size="sm" @click="loadDirectories">
        <RefreshCcw class="size-3.5" />
        重新加载
      </Button>
    </div>

    <div
      v-else-if="!entries.length"
      class="border-border/50 bg-card/30 flex h-44 flex-col items-center justify-center gap-2 rounded-lg border px-4 text-center"
    >
      <FolderOpen class="text-muted-foreground size-5" />
      <p class="text-xs font-medium">当前文件夹下没有子文件夹</p>
      <p class="text-muted-foreground text-[11px]">如果角色目录位于当前层级，可直接保存当前文件夹。</p>
    </div>

    <div v-else class="border-border/50 bg-card/30 h-44 overflow-y-auto rounded-lg border p-1.5">
      <div class="flex flex-col gap-1">
        <button
          v-for="entry in entries"
          :key="entry.path"
          type="button"
          class="group hover:border-border hover:bg-muted/60 text-foreground flex w-full items-center justify-between gap-2 rounded-lg border border-transparent px-2.5 py-2 text-left transition-all"
          @click="openDirectory(entry.path)"
        >
          <span class="flex min-w-0 items-center gap-2">
            <span class="bg-primary/10 text-primary flex size-6 shrink-0 items-center justify-center rounded-md">
              <Folder class="size-3.5" />
            </span>
            <span class="truncate font-mono text-xs">{{ entry.name }}</span>
          </span>
          <ChevronRight
            class="text-muted-foreground group-hover:text-foreground size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5"
          />
        </button>
      </div>
    </div>
  </div>
</template>
