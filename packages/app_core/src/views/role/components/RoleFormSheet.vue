<script setup lang="ts">
import { Loader2, TriangleAlert } from "@lucide/vue"
import { toast } from "vue-sonner"

import { RoleCreateRequest, RoleManageItem, RoleUpdateRequest } from "@app/core/apis/role/type"
import MobileDrawer from "@app/core/components/custom/drawer/MobileDrawer.vue"
import useDevice from "@app/core/hooks/useDevice"
import { composeRoleTags, createRoleDraft, getRoleStatusMeta, type RoleDraft, splitRoleTags, validateRoleDraft } from "@app/core/views/role/config"
import { Button } from "@shadcn/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@shadcn/ui/dialog"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@shadcn/ui/sheet"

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

const isEdit = computed(() => Boolean(props.role))
const statusMeta = computed(() => (props.role ? getRoleStatusMeta(props.role.status) : null))
const title = computed(() => (isEdit.value ? "编辑角色" : "新建角色"))

const form = reactive<RoleDraft>(createRoleDraft())
const errors = reactive<Record<string, string>>({})
/** 打开时的表单快照，用于判断是否存在未保存修改 */
const snapshot = ref<RoleDraft>(createRoleDraft())
/** 放弃修改确认框开关 */
const discardOpen = ref(false)

const clearErrors = () => {
  for (const key of Object.keys(errors)) delete errors[key]
}

const resetForm = () => {
  Object.assign(form, createRoleDraft(props.role))
  snapshot.value = { ...form, tags: [...form.tags] }
  clearErrors()
}

const isDirty = computed(() => {
  const base = snapshot.value
  return (
    form.name !== base.name ||
    form.camp !== base.camp ||
    form.race !== base.race ||
    form.status !== base.status ||
    composeRoleTags(form.tags) !== composeRoleTags(base.tags)
  )
})

watch(open, (visible) => {
  if (visible) {
    discardOpen.value = false
    resetForm()
  }
})

/** 统一关闭入口；移动端返回、取消和手势都先检查未保存修改 */
const requestClose = () => {
  if (isDirty.value) {
    discardOpen.value = true
    return
  }
  open.value = false
}

/** 移动抽屉的关闭守卫：有修改时先弹确认并保持抽屉打开 */
const beforeMobileClose = () => {
  if (!isDirty.value) return true
  discardOpen.value = true
  return false
}

const confirmDiscard = () => {
  discardOpen.value = false
  open.value = false
}
const keepEditing = () => {
  discardOpen.value = false
}

const validate = () => {
  clearErrors()
  const result = validateRoleDraft(form)
  Object.assign(errors, result)
  return Object.keys(result).length === 0
}

const handleSubmit = () => {
  if (props.isSubmitting || !validate()) return

  const fields = {
    name: form.name.trim(),
    camp: form.camp.trim(),
    race: form.race.trim(),
    tags: composeRoleTags(form.tags),
  }

  if (!props.role) {
    emit("create", fields)
    return
  }

  const data: RoleUpdateRequest = { id: props.role.id, ...fields }
  if (statusMeta.value?.canEditStatus && form.status !== props.role.status) data.status = form.status

  const unchanged =
    data.name === props.role.name &&
    data.camp === props.role.camp &&
    data.race === props.role.race &&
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
  <template v-if="isMobile">
    <!-- 移动端新建/编辑：全屏右入抽屉，顶部只保留返回和居中标题 -->
    <MobileDrawer v-model:open="open" :title="title" :before-close="beforeMobileClose">
      <form id="role-form" class="p-4" @submit.prevent="handleSubmit">
        <RoleFormFields
          :form="form"
          :errors="errors"
          :is-edit="isEdit"
          :status-meta="statusMeta"
          :camp-options="campOptions"
          :race-options="raceOptions"
        />
      </form>

      <template #footer>
        <div class="flex shrink-0 justify-end gap-2 border-t p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
          <Button type="button" variant="outline" :disabled="isSubmitting" @click="requestClose">取消</Button>
          <Button type="submit" form="role-form" :disabled="isSubmitting">
            <Loader2 v-if="isSubmitting" class="animate-spin" />
            {{ isSubmitting ? "保存中..." : "保存" }}
          </Button>
        </div>
      </template>
    </MobileDrawer>
  </template>

  <Sheet v-else v-model:open="open">
    <SheetContent side="right" class="gap-0 p-0 sm:max-w-md">
      <SheetHeader class="border-b p-4">
        <SheetTitle>{{ title }}</SheetTitle>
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
          <Button type="button" variant="outline" :disabled="isSubmitting" @click="requestClose">取消</Button>
          <Button type="submit" :disabled="isSubmitting">
            <Loader2 v-if="isSubmitting" class="animate-spin" />
            {{ isSubmitting ? "保存中..." : "保存" }}
          </Button>
        </SheetFooter>
      </form>
    </SheetContent>
  </Sheet>

  <!-- 未保存修改的二次确认：居中弹窗，不进入右抽屉返回层级 -->
  <Dialog v-model:open="discardOpen">
    <DialogContent class="sm:max-w-sm" @pointer-down-outside.prevent>
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <TriangleAlert class="text-destructive size-4" />
          放弃未保存的修改？
        </DialogTitle>
        <DialogDescription>关闭后本次填写的内容不会保存，且无法恢复。</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" @click="keepEditing">继续编辑</Button>
        <Button variant="destructive" @click="confirmDiscard">放弃修改</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
