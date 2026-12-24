<script setup lang="ts">
import { Globe } from "@lucide/vue"

import useSettings from "@app/core/hooks/useSettings"
import { normalizeGithubProxyPrefix } from "@app/core/utils/githubProxy"
import { Input } from "@shadcn/ui/input"
import { Label } from "@shadcn/ui/label"
import { Switch } from "@shadcn/ui/switch"

const settings = useSettings()

const enabled = computed({
  get: () => settings.getValue("general.githubProxyEnabled"),
  set: (value: boolean) => settings.setValue("general.githubProxyEnabled", value),
})

const proxyUrl = computed({
  get: () => settings.getValue("general.githubProxy"),
  set: (value: string) => settings.setValue("general.githubProxy", value ?? ""),
})

const trimmedUrl = computed(() => proxyUrl.value.trim())
/** 开启且填写了地址时的有效性提示（未填写视为无效配置） */
const invalidHint = computed(() => {
  if (!trimmedUrl.value) return "未填写代理地址，开启后仍会直连 GitHub"
  if (!normalizeGithubProxyPrefix(trimmedUrl.value)) return "代理地址无效，需以 http:// 或 https:// 开头且不含账号密码"
  return ""
})

const statusText = computed(() => {
  if (!enabled.value) return "已关闭，所有 GitHub 请求直连"
  const prefix = normalizeGithubProxyPrefix(trimmedUrl.value)
  return prefix ? `已开启，GitHub 请求会改写为「${prefix} + 原始地址」` : invalidHint.value
})

const proxyHint = computed(() =>
  enabled.value && invalidHint.value
    ? invalidHint.value
    : "适用于 Live2D 远程资源下载与角色识别模型更新。开启后请求（含 GitHub Token 鉴权头）会经代理转发，请仅在信任代理时开启。"
)
</script>

<template>
  <div class="divide-y">
    <div class="flex items-center justify-between gap-6 py-4">
      <div class="flex min-w-0 flex-col gap-1">
        <Label class="flex items-center gap-2 text-sm">
          <Globe class="text-muted-foreground size-3.5" />
          GitHub 代理
        </Label>
        <p class="text-muted-foreground text-xs">{{ statusText }}</p>
      </div>
      <Switch v-model="enabled" />
    </div>

    <div class="flex items-center justify-between gap-6 py-4">
      <div class="flex min-w-0 flex-col gap-1">
        <Label class="text-sm" for="general-github-proxy">GitHub 代理地址</Label>
        <p class="text-muted-foreground text-xs leading-relaxed">{{ proxyHint }}</p>
      </div>
      <Input
        id="general-github-proxy"
        v-model="proxyUrl"
        type="text"
        class="w-64 shrink-0 font-mono text-xs"
        placeholder="https://gh-proxy.com/"
        :disabled="!enabled"
        autocomplete="off"
        spellcheck="false"
      />
    </div>
  </div>
</template>
