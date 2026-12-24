<script setup lang="ts">
import { Check, CircleAlert, FolderOpen, GitBranch, Loader, Plus, RefreshCcw, Trash2, X } from "@lucide/vue"
import { toast } from "vue-sonner"

import { getLive2DAdapter, type GithubRepositoryInfo, type Live2DSource } from "@app/core/adapters/live2d"
import ResponsiveDialog from "@app/core/components/custom/dialog/ResponsiveDialog.vue"
import useDevice from "@app/core/hooks/useDevice"
import { useLive2DSourceStore } from "@app/core/stores/useLive2DSourceStore"
import { clearGithubListingCache } from "@app/core/utils/githubListingCache"
import { buildLive2DModelsCacheKey } from "@app/core/utils/live2dRemoteListing"
import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Input } from "@shadcn/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@shadcn/ui/select"

import Live2DSourceFolderBrowser from "./Live2DSourceFolderBrowser.vue"

import type { Live2DSourceChange } from "@app/core/utils/live2dSource"

const open = defineModel<boolean>("open", { default: false })
const emit = defineEmits<{
  (event: "change", payload: Live2DSourceChange): void
}>()
const sourceStore = useLive2DSourceStore()
const adapter = getLive2DAdapter()

const mode = ref<"list" | "add">("list")
const { isMobile } = useDevice()

/** 移动端顶栏返回：编辑新源时先回到源列表，而不是直接关闭整个抽屉 */
const handleMobileBack = () => {
  if (mode.value === "add") {
    mode.value = "list"
    return false
  }
  return true
}
const repoInput = ref("")
const resolving = ref(false)
const resolveError = ref("")
const resolvedRepo = ref<GithubRepositoryInfo | null>(null)
const rolesPath = ref("")
const branch = ref("")
const branchOptions = ref<string[]>([])
const loadingBranches = ref(false)
const branchLoadError = ref("")
const editingBranchSourceId = ref("")
const branchDraft = ref("")
const pendingSwitchSourceId = ref("")
let branchSeed = 0

const pendingSwitchSource = computed(() => sourceStore.sources.find((source) => source.id === pendingSwitchSourceId.value) ?? null)
const clearingSourceId = ref("")

const resetAddForm = () => {
  repoInput.value = ""
  resolving.value = false
  resolveError.value = ""
  resolvedRepo.value = null
  rolesPath.value = ""
  branch.value = ""
  branchOptions.value = []
  loadingBranches.value = false
  branchLoadError.value = ""
  branchSeed += 1
}

/**
 * 读取仓库分支列表；当前分支不在远程列表时仍保留为可选项
 * @param owner 仓库所有者
 * @param repo 仓库名
 * @param currentBranch 当前选中的分支
 */
const loadBranches = async (owner: string, repo: string, currentBranch = "") => {
  const seed = ++branchSeed
  loadingBranches.value = true
  branchLoadError.value = ""
  branchOptions.value = currentBranch ? [currentBranch] : []
  try {
    const list = await adapter.listGithubBranches(owner, repo)
    if (seed !== branchSeed) return
    const options = [...new Set(list)].sort((left, right) => left.localeCompare(right))
    if (currentBranch && !options.includes(currentBranch)) options.unshift(currentBranch)
    branchOptions.value = options
  } catch (error) {
    if (seed !== branchSeed) return
    branchLoadError.value = error instanceof Error ? error.message : String(error)
    branchOptions.value = currentBranch ? [currentBranch] : []
    console.error("获取 GitHub 分支列表失败:", error)
  } finally {
    if (seed === branchSeed) loadingBranches.value = false
  }
}

const retryBranches = () => {
  if (mode.value === "add" && resolvedRepo.value) {
    void loadBranches(resolvedRepo.value.owner, resolvedRepo.value.repoName, branch.value)
    return
  }
  const editing = sourceStore.sources.find((source) => source.id === editingBranchSourceId.value)
  if (editing) void loadBranches(editing.owner, editing.repo, branchDraft.value || editing.branch)
}

const cancelEditBranch = () => {
  editingBranchSourceId.value = ""
  branchDraft.value = ""
  branchSeed += 1
  loadingBranches.value = false
  branchLoadError.value = ""
  branchOptions.value = []
}

const startEditBranch = (source: Live2DSource) => {
  pendingSwitchSourceId.value = ""
  editingBranchSourceId.value = source.id
  branchDraft.value = source.branch
  void loadBranches(source.owner, source.repo, source.branch)
}

const saveBranch = async (source: Live2DSource) => {
  const nextBranch = branchDraft.value.trim()
  if (!nextBranch) return
  const previous = source
  const updated = sourceStore.switchSourceBranch(source.id, nextBranch)
  if (!updated) return
  cancelEditBranch()
  clearGithubListingCache(buildLive2DModelsCacheKey(previous))
  // 分支变更后原来源 ID 不再存在，清掉旧分支的缓存避免成为孤儿数据
  try {
    await adapter.clearSourceCache?.(previous)
  } catch (error) {
    console.error("清除旧分支缓存失败:", error)
    toast.error(error instanceof Error ? error.message : "清除旧分支缓存失败")
  }
  emit("change", { action: "branch", source: updated, previous })
  toast.success(`已切换 ${updated.repoName} 分支为 ${updated.branch}`)
}

const startAddSource = () => {
  resetAddForm()
  mode.value = "add"
}

const handleResolve = async () => {
  const input = repoInput.value.trim()
  if (!input || resolving.value) return
  resolving.value = true
  resolveError.value = ""
  resolvedRepo.value = null
  rolesPath.value = ""
  try {
    const info = await adapter.resolveGithubRepository(input)
    resolvedRepo.value = info
    branch.value = info.defaultBranch
    void loadBranches(info.owner, info.repoName, info.defaultBranch)
  } catch (error) {
    resolveError.value = error instanceof Error ? error.message : String(error)
    console.error("解析 GitHub 仓库失败:", error)
  } finally {
    resolving.value = false
  }
}

const handleSave = () => {
  const repo = resolvedRepo.value
  const path = rolesPath.value.trim().replace(/^\/+|\/+$/g, "")
  const branchName = branch.value.trim()
  if (!repo || !path || !branchName) return
  const source = sourceStore.addSource({
    owner: repo.owner,
    repo: repo.repo,
    repoName: repo.repoName,
    branch: branchName,
    rolesPath: path,
  })
  emit("change", { action: "add", source, previous: null })
  toast.success(`已保存模型源 ${source.repoName}`)
  mode.value = "list"
  resetAddForm()
  open.value = false
}

const requestUseSource = (source: Live2DSource) => {
  if (sourceStore.selectedSourceId === source.id) {
    pendingSwitchSourceId.value = ""
    // 已选中的源再次点击时也通知外部重新应用（Web 端用于从本地库切回该源）
    emit("change", { action: "select", source, previous: source })
    return
  }
  if (pendingSwitchSourceId.value === source.id) {
    pendingSwitchSourceId.value = ""
    return
  }
  if (editingBranchSourceId.value) cancelEditBranch()
  pendingSwitchSourceId.value = source.id
}

const confirmUseSource = () => {
  const source = pendingSwitchSource.value
  if (!source) return
  const previous = sourceStore.selectedSource
  sourceStore.selectSource(source.id)
  pendingSwitchSourceId.value = ""
  open.value = false
  emit("change", { action: "select", source, previous })
  toast.success(`已切换模型源 ${source.owner}/${source.repo}`)
}

const handleRemoveSource = async (source: Live2DSource) => {
  if (pendingSwitchSourceId.value === source.id) pendingSwitchSourceId.value = ""
  if (editingBranchSourceId.value === source.id) cancelEditBranch()
  sourceStore.removeSource(source.id)
  clearGithubListingCache(buildLive2DModelsCacheKey(source))
  toast.success(`已移除模型源 ${source.repoName}`)
  clearingSourceId.value = source.id
  try {
    await adapter.clearSourceCache?.(source)
  } catch (error) {
    console.error("清除模型源缓存失败:", error)
    toast.error(error instanceof Error ? error.message : "清除该模型源缓存失败")
  } finally {
    clearingSourceId.value = ""
    emit("change", { action: "remove", source: sourceStore.selectedSource, previous: source })
  }
}

watch(branch, (next, previous) => {
  if (!resolvedRepo.value || !previous || !next || next === previous) return
  rolesPath.value = ""
})

watch(open, (visible) => {
  if (!visible) {
    mode.value = "list"
    pendingSwitchSourceId.value = ""
    resetAddForm()
    cancelEditBranch()
  }
})
</script>

<template>
  <ResponsiveDialog
    v-model:open="open"
    :title="mode === 'add' ? '添加源' : '管理源'"
    :description="
      mode === 'add' ? '输入 GitHub 仓库地址，选择 live2d 角色目录或其父级目录。' : '添加、切换来源或切换分支，选择 live2d 角色目录或其父级目录。'
    "
    dialog-class="border-border/60 bg-card/95 backdrop-blur-2xl sm:max-w-[620px]"
    footer-class="border-border/60 bg-card/80 border-t px-5 py-3"
    :before-close="handleMobileBack"
  >
    <template #header>
      <div class="border-border/60 from-primary/15 via-card/90 to-card/95 border-b bg-gradient-to-br px-5 py-4">
        <div class="flex items-start gap-3 text-left">
          <div class="bg-primary/15 text-primary ring-primary/25 flex size-10 shrink-0 items-center justify-center rounded-xl ring-1">
            <FolderOpen class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex flex-col gap-1">
              <div class="text-base font-semibold tracking-tight">
                {{ mode === "add" ? "添加 Github 源" : "管理 Github 源" }}
              </div>
              <p class="text-muted-foreground text-xs leading-relaxed">
                {{
                  mode === "add"
                    ? "输入 GitHub 仓库地址，选择 live2d 角色目录或其父级目录。"
                    : "添加、切换来源或切换分支，选择 live2d 角色目录或其父级目录。"
                }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </template>

    <div class="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto px-5 py-4">
      <div class="flex flex-col gap-4">
        <template v-if="mode === 'list'">
          <div class="flex items-center justify-between gap-2">
            <p class="text-muted-foreground text-xs">共保存 {{ sourceStore.sources.length }} 个源</p>
            <Button size="sm" @click="startAddSource">
              <Plus class="size-3.5" />
              添加模型源
            </Button>
          </div>

          <div v-if="sourceStore.sources.length" class="flex flex-col gap-2">
            <div
              v-for="source in sourceStore.sources"
              :key="source.id"
              class="border-border/60 bg-muted/20 flex flex-col gap-2 rounded-xl border p-3 text-left transition-colors"
              :class="{
                'border-primary/60 bg-primary/10': sourceStore.selectedSourceId === source.id,
                'border-primary/40 bg-primary/5': pendingSwitchSourceId === source.id,
              }"
            >
              <div class="flex items-center justify-between gap-3">
                <button
                  type="button"
                  class="min-w-0 flex-1 rounded-lg text-left transition-colors"
                  :class="sourceStore.selectedSourceId === source.id ? 'cursor-default' : 'cursor-pointer hover:opacity-85'"
                  :title="sourceStore.selectedSourceId === source.id ? '当前选中的模型源' : '点击后确认切换模型源'"
                  @click="requestUseSource(source)"
                >
                  <div class="flex items-center gap-2">
                    <p class="truncate font-mono text-xs font-medium">{{ source.owner }}/{{ source.repo }}</p>
                    <Badge
                      v-if="adapter.storageMode === 'filesystem' && sourceStore.selectedSourceId === source.id"
                      variant="default"
                      class="h-5 gap-1 px-1.5 text-[10px]"
                    >
                      <Check class="size-3" />
                      当前使用
                    </Badge>
                  </div>
                  <div class="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                    <span class="inline-flex items-center gap-1 font-mono">
                      <GitBranch class="size-3" />
                      {{ source.branch }}
                    </span>
                    <span class="truncate font-mono" :title="source.rolesPath">{{ source.rolesPath }}</span>
                  </div>
                </button>
                <div class="flex shrink-0 items-center gap-1">
                  <Button variant="outline" size="sm" :disabled="editingBranchSourceId === source.id" @click="startEditBranch(source)">
                    <GitBranch class="size-3.5" />
                    切换分支
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    class="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    aria-label="删除模型源"
                    :disabled="clearingSourceId === source.id"
                    @click="handleRemoveSource(source)"
                  >
                    <Trash2 class="size-3.5" />
                  </Button>
                </div>
              </div>

              <div v-if="editingBranchSourceId === source.id" class="border-border/50 bg-background/40 flex flex-col gap-2 rounded-lg border p-2">
                <div class="flex flex-wrap items-center gap-2">
                  <Select v-model="branchDraft" :disabled="loadingBranches || !branchOptions.length">
                    <SelectTrigger class="h-8 min-w-36 flex-1 font-mono text-xs" aria-label="选择新的分支">
                      <SelectValue :placeholder="loadingBranches ? '正在加载分支列表…' : '请选择分支'" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem v-for="item in branchOptions" :key="item" :value="item" class="font-mono text-xs">
                        {{ item }}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Button size="sm" :disabled="!branchDraft.trim() || branchDraft.trim() === source.branch" @click="saveBranch(source)">
                    <Check class="size-3.5" />
                    保存分支
                  </Button>
                  <Button variant="ghost" size="sm" @click="cancelEditBranch">
                    <X class="size-3.5" />
                    取消
                  </Button>
                </div>
                <div v-if="loadingBranches" class="text-muted-foreground flex items-center gap-1.5 text-[11px]">
                  <Loader class="size-3 animate-spin" />
                  正在读取仓库分支列表…
                </div>
                <div v-else-if="branchLoadError" class="text-destructive flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span class="break-words">{{ branchLoadError }}</span>
                  <Button variant="ghost" size="sm" @click="retryBranches">
                    <RefreshCcw class="size-3.5" />
                    重试
                  </Button>
                </div>
              </div>
            </div>
          </div>

          <div
            v-else
            class="border-border/60 bg-background/30 flex flex-col items-center justify-center gap-2 rounded-xl border px-4 py-10 text-center"
          >
            <FolderOpen class="text-muted-foreground size-6" />
            <p class="text-sm font-medium">还没有保存的模型源</p>
            <p class="text-muted-foreground text-xs">添加一个 GitHub 仓库并选择角色目录或其父级目录后即可使用其中的模型。</p>
            <Button size="sm" @click="startAddSource">
              <Plus class="size-3.5" />
              添加模型源
            </Button>
          </div>
        </template>

        <template v-else>
          <div class="flex flex-col gap-2">
            <p class="text-xs font-medium">GitHub 仓库地址</p>
            <div class="flex items-center gap-2">
              <Input
                v-model="repoInput"
                placeholder="https://github.com/owner/repo 或 owner/repo 格式"
                aria-label="GitHub 仓库地址"
                :disabled="resolving"
                @keydown.enter.prevent="handleResolve"
              />
              <Button size="sm" :disabled="resolving || !repoInput.trim()" @click="handleResolve">
                <Loader v-if="resolving" class="size-3.5 animate-spin" />
                <RefreshCcw v-else class="size-3.5" />
                解析仓库
              </Button>
            </div>
          </div>

          <div
            v-if="resolveError"
            class="border-destructive/30 bg-destructive/5 text-destructive flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px]"
          >
            <CircleAlert class="mt-0.5 size-3.5 shrink-0" />
            <p class="break-words">{{ resolveError }}</p>
          </div>

          <template v-if="resolvedRepo">
            <div class="border-border/50 bg-muted/20 flex flex-col gap-2 rounded-xl border p-3 text-left">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="truncate font-mono text-xs font-medium">{{ resolvedRepo.owner }}/{{ resolvedRepo.repoName }}</p>
                <Badge variant="secondary" class="h-5 font-mono text-[10px]">
                  <GitBranch class="mr-1 size-3" />
                  {{ branch }}
                </Badge>
              </div>
              <Select v-model="branch" :disabled="loadingBranches || !branchOptions.length">
                <SelectTrigger class="w-full font-mono text-xs" aria-label="选择模型源分支">
                  <SelectValue :placeholder="loadingBranches ? '正在加载分支列表…' : '请选择分支'" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="item in branchOptions" :key="item" :value="item" class="font-mono text-xs">
                    <span class="flex items-center gap-2">
                      <GitBranch class="size-3" />
                      {{ item }}
                      <Badge v-if="item === resolvedRepo.defaultBranch" variant="secondary" class="h-4 px-1 text-[9px]"> 默认 </Badge>
                    </span>
                  </SelectItem>
                </SelectContent>
              </Select>
              <p class="text-muted-foreground text-[11px]">
                请进入角色目录所在的父级文件夹，例如
                <code class="bg-background/70 rounded px-1 py-0.5 font-mono">live2d/roles</code>。
              </p>
            </div>

            <div v-if="!resolvedRepo.owner || !resolvedRepo.repoName" />
            <template v-else>
              <Live2DSourceFolderBrowser
                v-model:path="rolesPath"
                :owner="resolvedRepo.owner"
                :repo="resolvedRepo.repoName"
                :reference="branch || resolvedRepo.defaultBranch"
              />
            </template>
          </template>
        </template>
      </div>
    </div>

    <template #footer>
      <template v-if="mode === 'add'">
        <Button v-if="!isMobile" variant="outline" size="sm" @click="mode = 'list'">返回</Button>
        <Button size="sm" :disabled="!resolvedRepo || !branch.trim() || !rolesPath.trim()" @click="handleSave">
          <FolderOpen class="size-3.5" />
          保存
        </Button>
      </template>
      <template v-else>
        <Button v-if="!isMobile" variant="outline" size="sm" @click="open = false">返回</Button>
        <Button size="sm" :disabled="!pendingSwitchSource" @click="confirmUseSource">
          <Check class="size-3.5" />
          确认切换
        </Button>
      </template>
    </template>
  </ResponsiveDialog>
</template>
