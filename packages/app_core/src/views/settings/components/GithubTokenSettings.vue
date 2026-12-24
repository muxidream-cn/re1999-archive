<script setup lang="ts">
import { ChevronRight, ExternalLink, Eye, EyeOff, KeyRound, Trash2 } from "@lucide/vue"

import { openUrl } from "@app/core/adapters/utils"
import ResponsiveDialog from "@app/core/components/custom/dialog/ResponsiveDialog.vue"
import useSettings from "@app/core/hooks/useSettings"
import { Button } from "@shadcn/ui/button"
import { Input } from "@shadcn/ui/input"
import { Label } from "@shadcn/ui/label"

const GITHUB_TOKENS_URL = "https://github.com/settings/tokens"

const settings = useSettings()
const open = ref(false)
/** Token 输入是否明文显示 */
const showToken = ref(false)
const githubToken = computed({
  get: () => settings.getValue("general.githubToken"),
  set: (value: string) => settings.setValue("general.githubToken", value),
})
const configured = computed(() => githubToken.value.trim().length > 0)

/** 清空本地保存的 Token */
const clearToken = () => {
  githubToken.value = ""
}

/** 在系统浏览器中打开 GitHub Token 生成页面 */
const openGithubTokens = () => {
  void openUrl(GITHUB_TOKENS_URL).catch((error) => console.warn("打开 GitHub Token 页面失败:", error))
}
</script>

<template>
  <button
    type="button"
    class="hover:bg-muted/40 flex w-full items-center justify-between gap-6 py-4 text-left transition-colors"
    @click="open = true"
  >
    <span class="flex min-w-0 flex-1 flex-col gap-1 text-left">
      <span class="w-40 shrink-0 text-sm sm:w-56">GitHub Token</span>
      <span class="text-muted-foreground text-xs">用于提高 GitHub API 请求额度</span>
    </span>
    <ChevronRight class="text-muted-foreground size-4 shrink-0" />
  </button>

  <ResponsiveDialog
    v-model:open="open"
    title="GitHub Token"
    description="用于本地的 GitHub API 请求，Token 仅保存在当前设备本地。建议只授予公开仓库只读权限，不要填写带写权限的 Token。"
    dialog-class="sm:max-w-[560px]"
  >
    <template #header>
      <div class="flex flex-col gap-1.5 border-b p-4 text-left">
        <div class="flex items-center gap-2 text-base font-semibold tracking-tight">
          <span class="bg-primary/15 text-primary ring-primary/25 flex size-8 shrink-0 items-center justify-center rounded-lg ring-1">
            <KeyRound class="size-4" />
          </span>
          GitHub Token
        </div>
        <p class="text-muted-foreground text-xs leading-relaxed">
          用于本地的 GitHub API 请求，如Live2D下载列表/角色识别仓库配置清单的请求。匿名访问 GitHub API 每小时仅 60 次，填写个人访问令牌后提升至每小时
          5000 次；Token 仅保存在当前设备本地。建议只授予公开仓库只读权限，不要填写带写权限的 Token。
        </p>
      </div>
    </template>

    <div class="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto p-4">
      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-2">
          <Label class="text-sm" for="general-github-token">Personal access token</Label>
          <div class="flex items-center gap-2">
            <Input
              id="general-github-token"
              v-model="githubToken"
              :type="showToken ? 'text' : 'password'"
              class="min-w-0 flex-1 font-mono text-xs"
              placeholder="格式如 github_pat_... 或 ghp_..."
              autocomplete="off"
              spellcheck="false"
            />
            <Button
              variant="outline"
              size="icon-sm"
              class="shrink-0"
              :title="showToken ? '隐藏 Token' : '显示 Token'"
              :aria-label="showToken ? '隐藏 Token' : '显示 Token'"
              @click="showToken = !showToken"
            >
              <EyeOff v-if="showToken" class="size-3.5" />
              <Eye v-else class="size-3.5" />
            </Button>
            <Button
              variant="destructive"
              size="sm"
              class="bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-700"
              :disabled="!configured"
              @click="clearToken"
            >
              <Trash2 class="size-3.5" />
            </Button>
          </div>
        </div>

        <div class="bg-muted/40 flex flex-col gap-2 rounded-lg p-3">
          <div class="flex items-center justify-between gap-2">
            <p class="text-sm font-medium">如何获取 Token</p>
            <Button variant="outline" size="sm" @click="openGithubTokens">
              <ExternalLink class="h-4 w-4" />
              前往 GitHub 生成
            </Button>
          </div>
          <ol class="text-muted-foreground flex list-decimal flex-col gap-1.5 pl-4 text-xs leading-relaxed">
            <li>登录 GitHub，右上角头像 → Settings。</li>
            <li>左侧菜单 → Developer settings → Personal access tokens。</li>
            <li>选择 Fine-grained tokens（推荐）→ Generate new token。</li>
            <li>填写名称（见下方说明）。</li>
            <li>Repository access 选择 Public repositories。</li>
            <li>Permissions 保持默认，不添加任何额外权限。</li>
            <li>生成后立即复制 token（只显示一次，关闭页面后不再显示）。</li>
          </ol>
          <p class="text-muted-foreground border-border/60 border-t pt-2 text-xs leading-relaxed">
            <span class="text-foreground/80 font-medium">命名说明：</span>
            Token 名称仅用于在 GitHub 的 Personal access tokens 列表中区分用途，不影响程序读取，例如 github_api_token 或
            GH_API_TOKEN；若改用环境变量提供 Token，程序读取的变量名固定为 GITHUB_TOKEN，与 Token 名称无关。
          </p>
        </div>
      </div>
    </div>
  </ResponsiveDialog>
</template>
