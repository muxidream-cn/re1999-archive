<script setup lang="ts">
import { ListOrdered, Sparkles } from "@lucide/vue"
import { computed } from "vue"

import { cn } from "@app/core/lib/utils"
import { Badge } from "@shadcn/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@shadcn/ui/card"
import { Progress } from "@shadcn/ui/progress"
import { Separator } from "@shadcn/ui/separator"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@shadcn/ui/tabs"

import type { RecognitionHead, RecognitionResult } from "@app/core/adapters/recognition"

const props = defineProps<{
  result: RecognitionResult | null
  activeTarget: number | "whole"
  roleNameMap: Map<number, string>
  rolesError: string | null
  rolesLoading: boolean
}>()

const emit = defineEmits<{
  selectTarget: [target: number | "whole"]
}>()

/** 候选来源标签项：各头部 + 整图兜底 */
interface TargetOption {
  key: string
  label: string
  value: number | "whole"
}

const roleNameFor = (roleId: number) => props.roleNameMap.get(roleId) ?? `角色 #${roleId}`

/**
 * 与识别框一致：Top1 候选过阈值才算可置信
 * @param head
 */
const headConfident = (head: RecognitionHead) => (head.candidates[0]?.confidencePercent ?? 0) > 0

const headTabLabel = (head: RecognitionHead) => {
  const number = `#${head.headIndex + 1}`
  if (!headConfident(head)) return number
  return `${number} ${roleNameFor(head.candidates[0]!.roleId)}`
}

const targets = computed<TargetOption[]>(() => {
  const current = props.result
  if (!current) return []
  const options: TargetOption[] = current.heads.map((head) => ({
    key: `head-${head.headIndex}`,
    label: headTabLabel(head),
    value: head.headIndex,
  }))
  const wholeLabel =
    current.wholeStatus === "whole_image" ? "整图兜底" : current.wholeStatus === "multi_person" ? "整图（多头取最大）" : "整图（单头）"
  options.push({ key: "whole", label: wholeLabel, value: "whole" })
  return options
})

const activeKey = computed(() => (props.activeTarget === "whole" ? "whole" : `head-${props.activeTarget}`))
const activeHead = computed(() => props.result?.heads.find((head) => head.headIndex === props.activeTarget) ?? null)
const activeCandidates = computed(() => {
  const current = props.result
  if (!current) return []
  if (props.activeTarget === "whole") return current.wholeCandidates
  return activeHead.value?.candidates ?? []
})
const activeSummary = computed(() => {
  const current = props.result
  if (!current) return ""
  if (props.activeTarget === "whole") {
    if (current.wholeStatus === "whole_image") return "未检测到头部，使用整张图片提取特征"
    if (current.wholeStatus === "multi_person") return "多头部场景：整图候选取自最大头部的裁剪图，与“#1”一致"
    return "单头部场景：整图候选即该头部的裁剪图结果"
  }
  const head = activeHead.value
  return head ? `第 ${head.headIndex + 1} 个头 · 占画面 ${(head.areaRatio * 100).toFixed(1)}%` : ""
})

const handleTabChange = (value: unknown) => {
  const raw = String(value)
  if (raw === "whole") {
    emit("selectTarget", "whole")
    return
  }
  const parsed = Number(raw.replace("head-", ""))
  if (Number.isFinite(parsed)) emit("selectTarget", parsed)
}
</script>

<template>
  <Card class="flex min-h-0 flex-col text-left">
    <CardHeader>
      <CardTitle class="flex items-center gap-2">
        <ListOrdered class="text-primary size-4" />
        候选角色
      </CardTitle>
      <CardDescription>按头部展示最匹配的 Top-K 角色；差异度越低越像，低于阈值才判定为可信。</CardDescription>
    </CardHeader>

    <CardContent class="flex min-h-0 flex-1 flex-col gap-3">
      <div
        v-if="!result"
        class="border-border bg-muted/30 flex min-h-[200px] flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-6 text-center"
      >
        <Sparkles class="text-muted-foreground size-5" />
        <p class="text-sm font-medium">等待识别</p>
        <p class="text-muted-foreground text-xs">置入图片或选择缩略图后，这里会按头部列出最匹配的角色候选、相似度与置信度。</p>
      </div>

      <template v-else>
        <div class="text-muted-foreground flex flex-wrap items-center gap-2 text-[11px]">
          <Badge variant="outline" class="font-mono">阈值 {{ result.threshold.toFixed(4) }}</Badge>
          <Badge variant="secondary">{{ result.nHeads }} 个头</Badge>
          <span>差异度 = 1 − 余弦相似度</span>
        </div>

        <Tabs :model-value="activeKey" class="min-h-0 gap-2" @update:model-value="handleTabChange">
          <TabsList variant="line" class="max-w-full justify-start overflow-x-auto overflow-y-hidden">
            <TabsTrigger v-for="target in targets" :key="target.key" :value="target.key">{{ target.label }}</TabsTrigger>
          </TabsList>
          <TabsContent :value="activeKey" class="flex flex-col gap-2">
            <p v-if="activeSummary" class="text-muted-foreground text-[11px]">{{ activeSummary }}</p>

            <div
              v-for="(candidate, rank) in activeCandidates"
              :key="candidate.roleId"
              class="flex flex-col gap-1.5 rounded-lg border p-2.5 transition-colors"
              :class="cn(rank === 0 && candidate.confidencePercent > 0 ? 'border-primary/40 bg-primary/5' : 'border-border bg-card')"
            >
              <div class="flex items-center gap-2">
                <span
                  class="flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold"
                  :class="cn(rank === 0 && candidate.confidencePercent > 0 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')"
                >
                  {{ rank + 1 }}
                </span>
                <span class="min-w-0 flex-1 truncate text-sm font-medium" :title="roleNameFor(candidate.roleId)">{{
                  roleNameFor(candidate.roleId)
                }}</span>
                <Badge v-if="candidate.confidencePercent > 0" variant="default">可信 {{ candidate.confidencePercent.toFixed(1) }}%</Badge>
                <Badge v-else variant="secondary">未过阈值</Badge>
                <Badge v-if="candidate.tieCount > 1" variant="outline">并列 ×{{ candidate.tieCount }}</Badge>
              </div>
              <Progress :model-value="Math.min(100, Math.max(0, candidate.confidencePercent))" class="h-1.5" />
              <div class="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] tabular-nums">
                <span>角色 #{{ candidate.roleId }}</span>
                <span>相似度 {{ candidate.similarityPercent.toFixed(1) }}%</span>
                <span>差异度 {{ candidate.scoreRaw.toFixed(4) }}</span>
                <span>置信度 {{ candidate.confidencePercent.toFixed(1) }}%</span>
              </div>
            </div>
            <p v-if="!activeCandidates.length" class="text-muted-foreground text-xs">当前来源没有候选结果。</p>

            <p v-if="rolesError" class="text-muted-foreground text-[11px]">角色名接口不可用，当前仅显示角色编号。</p>
            <p v-else-if="rolesLoading" class="text-muted-foreground text-[11px]">正在加载角色名…</p>
          </TabsContent>
        </Tabs>

        <Separator />
        <ul class="text-muted-foreground flex list-disc flex-col gap-1 pl-4 text-left text-[11px] leading-relaxed">
          <li>差异度低于 {{ result.threshold.toFixed(4) }} 视为可信；未过阈值的候选仅供参考。</li>
          <li>「并列」表示该角色有多张入库图片并列最相似，不代表结果不确定。</li>
          <li>模型能力限制：立绘 Top-1 约 94%、场景图约 61%、无脸图约 4%；非人形角色（如 APPLe）可能检测不到头部。</li>
        </ul>
      </template>
    </CardContent>
  </Card>
</template>
