<script setup lang="ts">
import { Loader2 } from "@lucide/vue"
import { toast } from "vue-sonner"

import { RoleCreateRequest, RoleManageItem, RoleUpdateRequest } from "@app/core/apis/role/type"
import useDevice from "@app/core/hooks/useDevice"
import { composeRoleTags, createRoleDraft, getRoleStatusMeta, type RoleDraft, splitRoleTags, validateRoleDraft } from "@app/core/views/role/config"

import RoleFormFields from "./RoleFormFields.vue"

const props = defineProps({
  /** 当前编辑的角色，为空表示新增 */
  role: {
    type: Object as PropType<RoleManageItem | null>,
    default: null,
  },
  /** 提交中(用于禁用按钮与防重复提交) */
  isSubmitting: {
    type: Boolean,
    default: false,
  },
  /** 阵营建议项(来自现有角色数据) */
  campOptions: {
    type: Array as PropType<SelectOptionType[]>,
    default: () => [],
  },
  /** 种族建议项(来自现有角色数据) */
  raceOptions: {
    type: Array as PropType<SelectOptionType[]>,
    default: () => [],
  },
})

const open = defineModel<boolean>("open", { default: false })

const emit = defineEmits<{
  /** 新增角色 */
  (e: "create", data: RoleCreateRequest): void
  /** 修改角色 */
  (e: "update", data: RoleUpdateRequest): void
}>()

const { isMobile } = useDevice()

/** 是否为编辑模式 */
const isEdit = computed(() => Boolean(props.role))
/** 当前角色的状态元信息 */
const statusMeta = computed(() => (props.role ? getRoleStatusMeta(props.role.status) : null))
/** 抽屉方向：移动端底部，桌面端右侧 */
const sheetSide = computed<"bottom" | "right">(() => (isMobile.value ? "bottom" : "right"))

/** 表单数据(status 仅在编辑时使用) */
const form = reactive<RoleDraft>(createRoleDraft())

/** 字段错误信息 */
const errors = reactive<Record<string, string>>({})

/** 清空错误信息 */
const clearErrors = () => {
  for (const key of Object.keys(errors)) delete errors[key]
}

/** 用当前角色(或空值)重置表单 */
const resetForm = () => {
  Object.assign(form, createRoleDraft(props.role))
  clearErrors()
}

/** 抽屉打开时按当前角色初始化表单 */
watch(open, (visible) => {
  if (visible) resetForm()
})

/** 前端校验，规则与服务端 RoleInsertSchema 保持一致 */
const validate = () => {
  clearErrors()
  const result = validateRoleDraft(form)
  Object.assign(errors, result)
  return Object.keys(result).length === 0
}

/** 提交表单 */
const handleSubmit = () => {
  if (props.isSubmitting || !validate()) return

  const fields = {
    name: form.name.trim(),
    camp: form.camp.trim(),
    race: form.race.trim(),
    // 标签在代码内拼成英文逗号分隔的字符串
    tags: composeRoleTags(form.tags),
  }

  if (!props.role) {
    emit("create", fields)
    return
  }

  const data: RoleUpdateRequest = { id: props.role.id, ...fields }
  // 状态仅在允许切换且确有变化时提交，避免后端"该信息已被锁定"类拒绝
  if (statusMeta.value?.canEditStatus && form.status !== props.role.status) data.status = form.status

  const unchanged =
    data.name === props.role.name &&
    data.camp === props.role.camp &&
    data.race === props.role.race &&
    // 原始标签串可能带空格，比较前统一规范化，避免误判为已修改
    data.tags === composeRoleTags(splitRoleTags(props.role.tags)) &&
    data.status === undefined

  if (unchanged) {
    toast.info("未检测到变更内容")
    return
  }

  emit("update", data)
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent :side="sheetSide" class="gap-0 p-0" :class="isMobile ? 'max-h-[85vh] rounded-t-xl' : 'sm:max-w-md'">
      <SheetHeader class="border-b p-4">
        <SheetTitle>{{ isEdit ? "编辑角色" : "新建角色" }}</SheetTitle>
        <SheetDescription>
          {{ isEdit ? `ID #${role?.id} · ${statusMeta?.description ?? ""}` : "创建一条新的角色档案，保存后立即生效" }}
        </SheetDescription>
      </SheetHeader>

      <form class="flex min-h-0 flex-1 flex-col" @submit.prevent="handleSubmit">
        <div class="flex-1 overflow-y-auto p-4">
          <RoleFormFields
            :form="form"
            :errors="errors"
            :is-edit="isEdit"
            :status-meta="statusMeta"
            :camp-options="campOptions"
            :race-options="raceOptions"
          />
        </div>

        <SheetFooter class="flex-row justify-end gap-2 border-t p-4">
          <Button type="button" variant="outline" :disabled="isSubmitting" @click="open = false">取消</Button>
          <Button type="submit" :disabled="isSubmitting">
            <Loader2 v-if="isSubmitting" class="animate-spin" />
            {{ isSubmitting ? "保存中..." : "保存" }}
          </Button>
        </SheetFooter>
      </form>
    </SheetContent>
  </Sheet>
</template>
