<script setup lang="ts">
import { ChevronRight, Globe, RotateCcw } from "@lucide/vue"

import ResponsiveDialog from "@app/core/components/custom/dialog/ResponsiveDialog.vue"
import useSettings from "@app/core/hooks/useSettings"
import { normalizeGithubProxyPrefix } from "@app/core/utils/githubProxy"
import { DEFAULT_GITHUB_PROXY_URL } from "@app/core/views/settings/schema"
import { Button } from "@shadcn/ui/button"
import { Input } from "@shadcn/ui/input"
import { Label } from "@shadcn/ui/label"
import { Switch } from "@shadcn/ui/switch"

const settings = useSettings()
const open = ref(false)

const enabled = computed({
  get: () => settings.getValue("general.githubProxyEnabled"),
  set: (value: boolean) => settings.setValue("general.githubProxyEnabled", value),
})

const proxyUrl = computed({
  get: () => settings.getValue("general.githubProxy"),
  set: (value: string) => settings.setValue("general.githubProxy", value ?? ""),
})

const trimmedUrl = computed(() => proxyUrl.value.trim())
/** 规范化后的代理前缀，非法时为空字符串 */
const normalizedPrefix = computed(() => normalizeGithubProxyPrefix(trimmedUrl.value))

/** 代理地址是否非法时的提示 */
const invalidHint = computed(() => {
  if (!trimmedUrl.value) return "未填写代理地址，当前仍会直连 GitHub"
  if (!normalizedPrefix.value) return "代理地址无效，需以 http:// 或 https:// 开头且不含账号密码"
  return ""
})

/** 代理改写效果示例，帮助确认地址格式 */
const previewText = computed(() => {
  if (!normalizedPrefix.value) return ""
  return `${normalizedPrefix.value}https://raw.githubusercontent.com/owner/repo/main/file`
})

/** 地址行的状态摘要 */
const addressSummary = computed(() => {
  if (!trimmedUrl.value) return "未填写"
  return normalizedPrefix.value ? trimmedUrl.value : "地址无效"
})

/** 恢复默认代理地址 */
const resetProxy = () => {
  proxyUrl.value = DEFAULT_GITHUB_PROXY_URL
}
</script>

<template>
  <div class="divide-y">
    <div class="flex items-center justify-between gap-6 py-4">
      <div class="flex min-w-0 flex-1 flex-col gap-1 text-left">
        <Label class="flex w-40 shrink-0 items-center gap-2 text-sm sm:w-56">GitHub 代理</Label>
        <p class="text-muted-foreground text-xs leading-relaxed">通过代理访问 GitHub</p>
      </div>
      <Switch v-model="enabled" aria-label="GitHub 代理" />
    </div>

    <button
      type="button"
      class="hover:bg-muted/40 flex w-full items-center justify-between gap-6 py-4 text-left transition-colors"
      @click="open = true"
    >
      <span class="flex min-w-0 flex-1 flex-col gap-1 text-left">
        <span class="w-40 shrink-0 text-sm sm:w-56">GitHub 代理地址</span>
        <span class="text-muted-foreground text-xs leading-relaxed">
          {{ invalidHint || "请仅在信任代理时开启" }}
        </span>
      </span>
      <span class="flex min-w-0 shrink items-center gap-1">
        <span class="text-muted-foreground max-w-48 truncate font-mono text-xs">{{ addressSummary }}</span>
        <ChevronRight class="text-muted-foreground size-4 shrink-0" />
      </span>
    </button>
  </div>

  <ResponsiveDialog
    v-model:open="open"
    title="GitHub 代理地址"
    description="设置 GitHub 请求使用的代理前缀，仅在开启「GitHub 代理」后生效。"
    dialog-class="sm:max-w-[560px]"
  >
    <template #header>
      <div class="flex flex-col gap-1.5 border-b p-4 text-left">
        <div class="flex items-center gap-2 text-base font-semibold tracking-tight">
          <span class="bg-primary/15 text-primary ring-primary/25 flex size-8 shrink-0 items-center justify-center rounded-lg ring-1">
            <Globe class="size-4" />
          </span>
          GitHub 代理地址
        </div>
        <p class="text-muted-foreground text-xs leading-relaxed">
          用于 Live2D 远程资源、角色识别等 GitHub API、raw 与 Release 资源请求。开启「GitHub 代理」后，所有 GitHub 请求会改写为「代理前缀 + 原始
          GitHub 地址」；地址仅保存在当前设备本地，请仅在信任该代理时填写并开启。
        </p>
      </div>
    </template>

    <div class="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto p-4">
      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-2">
          <Label class="text-sm" for="general-github-proxy">代理地址前缀</Label>
          <div class="flex items-center gap-2">
            <Input
              id="general-github-proxy"
              v-model="proxyUrl"
              type="text"
              class="min-w-0 flex-1 font-mono text-xs"
              placeholder="https://gh-proxy.com/"
              autocomplete="off"
              spellcheck="false"
            />
            <Button variant="outline" size="icon-sm" class="shrink-0" title="恢复默认地址" aria-label="恢复默认地址" @click="resetProxy">
              <RotateCcw class="size-3.5" />
            </Button>
          </div>
          <p class="text-xs leading-relaxed" :class="trimmedUrl && !normalizedPrefix ? 'text-destructive' : 'text-muted-foreground'">
            {{
              trimmedUrl && !normalizedPrefix
                ? invalidHint
                : trimmedUrl
                  ? "地址有效，请求会改写为「代理前缀 + 原始 GitHub 地址」。"
                  : "填写形如 https://gh-proxy.com/ 的代理前缀；留空时即使开启开关也会直连 GitHub。"
            }}
          </p>
          <p v-if="previewText" class="bg-muted/40 text-muted-foreground rounded-lg px-3 py-2 font-mono text-[11px] leading-relaxed break-all">
            示例：{{ previewText }}
          </p>
        </div>

        <div class="bg-muted/40 flex flex-col gap-2 rounded-lg p-3">
          <p class="text-sm font-medium">填写说明</p>
          <ul class="text-muted-foreground flex list-disc flex-col gap-1.5 pl-4 text-xs leading-relaxed">
            <li>默认代理地址仅作为示例，不保证安全可用，请自行甄别。</li>
            <li>必须为 http:// 或 https:// 开头的完整地址，不能包含账号密码。</li>
            <li>建议以 / 结尾；未填写 / 时会自动补齐后再拼接原始 GitHub 地址。</li>
            <li>仅作用于 GitHub 域名（api.github.com、raw.githubusercontent.com、github.com 等）的请求，其他地址不受影响。</li>
            <li>代理只改写请求地址，不会中转或替换 Token；关闭「GitHub 代理」开关后立即恢复直连。</li>
          </ul>
          <p class="text-muted-foreground border-border/60 border-t pt-2 text-xs leading-relaxed">
            <span class="text-foreground/80 font-medium">安全提示：</span>
            公共代理可能会记录或篡改返回内容，请仅在信任该代理时开启。若 GitHub 可直连，建议保持关闭。
          </p>
        </div>
      </div>
    </div>
  </ResponsiveDialog>
</template>
