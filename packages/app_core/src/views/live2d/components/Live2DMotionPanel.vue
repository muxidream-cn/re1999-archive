<script setup lang="ts">
import { Check, Images, Sparkles } from "@lucide/vue"

import { Badge } from "@shadcn/ui/badge"
import { Button } from "@shadcn/ui/button"
import { Card } from "@shadcn/ui/card"

const props = defineProps<{
  /** 可播放的动作组 */
  motions: string[]
  /** 可切换的表情 id */
  expressions: string[]
  /** 当前选中的动作组 */
  activeMotion: string
  /** 当前选中的表情 id */
  activeExpression: string
  /** 控件是否禁用（模型未就绪或加载中） */
  disabled: boolean
  /** 是否单列纵排（移动端半屏抽屉内使用，避免按钮过挤） */
  singleColumn?: boolean
}>()

const emit = defineEmits<{
  /** 播放指定动作组 */
  playMotion: [group: string]
  /** 切换到指定表情 */
  setExpression: [expressionId: string]
}>()

const MOTION_LABELS: Record<string, string> = {
  b_idle: "待机",
  b_diantou: "点头",
  b_ditou: "低头",
  b_liaofa: "撩发",
  b_yangtou: "仰头",
  b_yaotou: "摇头",
  t_bizui: "嘟嘴",
  t_chijing: "吃惊",
  t_chijing_bizui: "吃惊·嘟嘴",
  t_haixiu: "害羞",
  t_haixiu_bizui: "害羞·嘟嘴",
  t_idle: "面部待机",
  t_kaixin: "开心",
  t_kaixin_bizui: "开心·嘟嘴",
  t_nanguo: "难过",
  t_nanguo_bizui: "难过·嘟嘴",
  t_shengqi: "生气",
  t_shengqi_bizui: "生气·嘟嘴",
}

const EXPRESSION_LABELS: Record<string, string> = {
  e_idle: "默认",
  e_kaixin: "开心",
  e_shengqi: "生气",
  e_nanguo: "难过",
  e_chijing: "吃惊",
  e_haixiu: "害羞",
}

/**
 * 动作组中文名，未收录的保持原样
 * @param group 动作组标识
 */
const formatMotionLabel = (group: string) => MOTION_LABELS[group] ?? group

/**
 * 表情中文名，未收录的保持原样
 * @param id 表情标识
 */
const formatExpressionLabel = (id: string) => EXPRESSION_LABELS[id] ?? id
</script>

<template>
  <div class="flex min-w-0 flex-col gap-3">
    <Card class="ring-border/50 bg-card/75 flex min-h-0 flex-col gap-3 border-0 p-4 ring-1 backdrop-blur-xl">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-sm font-medium">
          <Sparkles class="text-primary size-4" />
          动作
        </div>
        <Badge variant="outline" class="text-muted-foreground">{{ props.motions.length }}</Badge>
      </div>
      <div v-if="props.motions.length" class="grid max-h-80 gap-1.5 overflow-y-auto pr-1" :class="props.singleColumn ? 'grid-cols-1' : 'grid-cols-2'">
        <Button
          v-for="group in props.motions"
          :key="group"
          :variant="props.activeMotion === group ? 'default' : 'outline'"
          size="sm"
          class="justify-start overflow-hidden"
          :title="group"
          :disabled="props.disabled"
          @click="emit('playMotion', group)"
        >
          <Check v-if="props.activeMotion === group" class="size-3 shrink-0" />
          <span class="truncate">{{ formatMotionLabel(group) }}</span>
        </Button>
      </div>
      <p v-else class="text-muted-foreground text-xs leading-relaxed">模型就绪后将在此展示可播放的动作组。</p>
    </Card>

    <Card class="ring-border/50 bg-card/75 flex min-h-0 flex-col gap-3 border-0 p-4 ring-1 backdrop-blur-xl">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-sm font-medium">
          <Images class="text-primary size-4" />
          表情
        </div>
        <Badge variant="outline" class="text-muted-foreground">{{ props.expressions.length }}</Badge>
      </div>
      <div
        v-if="props.expressions.length"
        class="grid max-h-72 gap-1.5 overflow-y-auto pr-1"
        :class="props.singleColumn ? 'grid-cols-1' : 'grid-cols-2'"
      >
        <Button
          v-for="expressionId in props.expressions"
          :key="expressionId"
          :variant="props.activeExpression === expressionId ? 'default' : 'outline'"
          size="sm"
          class="justify-start overflow-hidden"
          :title="expressionId"
          :disabled="props.disabled"
          @click="emit('setExpression', expressionId)"
        >
          <Check v-if="props.activeExpression === expressionId" class="size-3 shrink-0" />
          <span class="truncate">{{ formatExpressionLabel(expressionId) }}</span>
        </Button>
      </div>
      <p v-else class="text-muted-foreground text-xs leading-relaxed">模型就绪后将在此展示可切换的表情。</p>
    </Card>

    <div class="text-muted-foreground px-1 text-left text-[11px] leading-relaxed">
      提示：300301_hujisheng 没有可点击区域（HitAreas），以动作播放与表情切换为主。
    </div>
  </div>
</template>
