<script setup lang="ts">
import { ROLE_STATUS_SELECT_OPTIONS, type RoleDraft, type RoleStatusMeta } from "@app/core/views/role/config"

import FieldComboInput from "./FieldComboInput.vue"

defineProps({
  /** 表单草稿(由父组件持有，字段在此双向绑定) */
  form: {
    type: Object as PropType<RoleDraft>,
    required: true,
  },
  /** 字段错误信息 */
  errors: {
    type: Object as PropType<Record<string, string>>,
    default: () => ({}),
  },
  /** 是否为编辑态(仅编辑态展示状态选择) */
  isEdit: {
    type: Boolean,
    default: false,
  },
  /** 当前角色的状态元信息(控制状态是否可改) */
  statusMeta: {
    type: Object as PropType<RoleStatusMeta | null>,
    default: null,
  },
  /** 阵营建议项 */
  campOptions: {
    type: Array as PropType<SelectOptionType[]>,
    default: () => [],
  },
  /** 种族建议项 */
  raceOptions: {
    type: Array as PropType<SelectOptionType[]>,
    default: () => [],
  },
  /** 字段 id 前缀(同一页面存在多个表单时避免 id 冲突) */
  idPrefix: {
    type: String,
    default: "role",
  },
})
</script>

<template>
  <div class="space-y-4">
    <!-- 基础信息 -->
    <section class="space-y-3">
      <h3 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">基础信息</h3>

      <div class="space-y-1.5">
        <Label :for="`${idPrefix}-name`">角色名称</Label>
        <Input :id="`${idPrefix}-name`" v-model="form.name" maxlength="50" placeholder="例如：维尔汀" :aria-invalid="Boolean(errors.name)" />
        <p v-if="errors.name" class="text-destructive text-xs">{{ errors.name }}</p>
      </div>

      <div class="space-y-1.5">
        <Label :for="`${idPrefix}-camp`">所属阵营</Label>
        <FieldComboInput
          :id="`${idPrefix}-camp`"
          v-model="form.camp"
          :options="campOptions"
          placeholder="选择现有阵营或直接输入新增"
          :invalid="Boolean(errors.camp)"
        />
        <p class="text-muted-foreground text-xs">可从现有阵营中选择，也可直接输入新阵营</p>
        <p v-if="errors.camp" class="text-destructive text-xs">{{ errors.camp }}</p>
      </div>

      <div class="space-y-1.5">
        <Label :for="`${idPrefix}-race`">种族</Label>
        <FieldComboInput
          :id="`${idPrefix}-race`"
          v-model="form.race"
          :options="raceOptions"
          placeholder="选择现有种族或直接输入新增"
          :invalid="Boolean(errors.race)"
        />
        <p class="text-muted-foreground text-xs">可从现有种族中选择，也可直接输入新种族</p>
        <p v-if="errors.race" class="text-destructive text-xs">{{ errors.race }}</p>
      </div>
    </section>

    <Separator />

    <!-- 标签 -->
    <section class="space-y-3">
      <h3 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">分类与标签</h3>

      <div class="space-y-1.5">
        <Label :for="`${idPrefix}-tags`">标签</Label>
        <TagsInput v-model="form.tags" :add-on-blur="true" :duplicate="false">
          <TagsInputItem v-for="tag in form.tags" :key="tag" :value="tag">
            <TagsInputItemText />
            <TagsInputItemDelete />
          </TagsInputItem>
          <TagsInputInput :id="`${idPrefix}-tags`" placeholder="角色别称" class="min-w-32" />
        </TagsInput>
        <p class="text-muted-foreground text-xs">输入标签后，按回车键添加</p>
        <p v-if="errors.tags" class="text-destructive text-xs">{{ errors.tags }}</p>
      </div>
    </section>

    <!-- 状态(仅编辑态) -->
    <template v-if="isEdit">
      <Separator />
      <section class="space-y-3">
        <h3 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">状态</h3>
        <div class="space-y-1.5">
          <Label :for="`${idPrefix}-status`">角色状态</Label>
          <Select v-model="form.status" :disabled="!statusMeta?.canEditStatus">
            <SelectTrigger :id="`${idPrefix}-status`" class="w-full">
              <SelectValue placeholder="请选择状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="option in ROLE_STATUS_SELECT_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</SelectItem>
            </SelectContent>
          </Select>
          <p class="text-muted-foreground text-xs">
            {{ statusMeta?.canEditStatus ? "切换状态会影响该角色后续的可修改与可删除范围" : "当前状态下不可变更状态，仅删除操作会将其标记为已删除" }}
          </p>
        </div>
      </section>
    </template>
  </div>
</template>
