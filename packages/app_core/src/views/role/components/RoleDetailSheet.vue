<script setup lang="ts">
import { BookOpen, Loader2, Pencil, Trash2, TriangleAlert } from "@lucide/vue"
import { toast } from "vue-sonner"

import { RoleManageItem, RoleUpdateRequest } from "@app/core/apis/role/type"
import MobileDrawer from "@app/core/components/custom/drawer/MobileDrawer.vue"
import useDevice from "@app/core/hooks/useDevice"
import {
  composeRoleTags,
  createRoleDraft,
  getRoleStatusMeta,
  RoleTimeFormat,
  type RoleDraft,
  type RoleTimeFormatType,
  splitRoleTags,
  validateRoleDraft,
} from "@app/core/views/role/config"

import RoleFormFields from "./RoleFormFields.vue"
import RoleTime from "./RoleTime.vue"
import RoleWikiDialog from "./RoleWikiDialog.vue"

const props = defineProps({
  /** 当前查看的角色 */
  role: {
    type: Object as PropType<RoleManageItem | null>,
    default: null,
  },
  /** 提交中(保存按钮 loading / 防重复提交) */
  isSubmitting: {
    type: Boolean,
    default: false,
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
  /** 时间显示格式 */
  timeFormat: {
    type: String as PropType<RoleTimeFormatType>,
    default: RoleTimeFormat.relative,
  },
  /** 打开时直接进入编辑态(列表「编辑」入口使用) */
  editOnOpen: {
    type: Boolean,
    default: false,
  },
})

const open = defineModel<boolean>("open", { default: false })

const emit = defineEmits<{
  /** 提交修改 */
  (e: "update", data: RoleUpdateRequest): void
  /** 请求删除 */
  (e: "delete", role: RoleManageItem): void
}>()

const { isMobile } = useDevice()

/** wiki 二次确认弹窗开关 */
const wikiOpen = ref(false)

/** 打开 wiki 二次确认(不保证词条存在，先确认再跳转) */
const openWiki = () => {
  if (!props.role) return
  wikiOpen.value = true
}

/** 抽屉形态：只读详情 / 同抽屉编辑 */
const mode = ref<"view" | "edit">("view")
/** 编辑草稿 */
const draft = reactive<RoleDraft>(createRoleDraft())
/** 进入编辑态时的快照，用于变更检测 */
const snapshot = ref<RoleDraft>(createRoleDraft())
/** 字段错误信息 */
const errors = reactive<Record<string, string>>({})
/** 放弃修改二次确认开关 */
const discardOpen = ref(false)
/** 待执行的放弃动作 */
const pendingAction = ref<"close" | "cancel" | null>(null)
/** 是否由「编辑」入口直接进入(取消即关闭抽屉，而不是回到详情) */
const enteredInEdit = ref(false)

const isEdit = computed(() => mode.value === "edit")
const statusMeta = computed(() => (props.role ? getRoleStatusMeta(props.role.status) : null))
const roleTags = computed(() => splitRoleTags(props.role?.tags))

/** 编辑态下是否存在未保存的修改 */
const isDirty = computed(() => {
  if (mode.value !== "edit") return false
  const base = snapshot.value
  return (
    draft.name !== base.name ||
    draft.camp !== base.camp ||
    draft.race !== base.race ||
    composeRoleTags(draft.tags) !== composeRoleTags(base.tags) ||
    draft.status !== base.status
  )
})

/** 清空错误信息 */
const clearErrors = () => {
  for (const key of Object.keys(errors)) delete errors[key]
}

/** 进入编辑态 */
const startEdit = () => {
  if (!props.role) return
  Object.assign(draft, createRoleDraft(props.role))
  snapshot.value = { ...draft, tags: [...draft.tags] }
  clearErrors()
  mode.value = "edit"
}

/** 从详情页点「编辑」进入编辑态(取消后回到详情，而不是关闭抽屉) */
const startEditFromDetail = () => {
  enteredInEdit.value = false
  startEdit()
}

/** 取消编辑：详情内进入则回到详情，直接进入则关闭抽屉(有变更时先确认) */
const cancelEdit = () => {
  if (isDirty.value) {
    pendingAction.value = "cancel"
    discardOpen.value = true
    return
  }
  if (enteredInEdit.value) {
    open.value = false
    return
  }
  mode.value = "view"
}

/** 统一关闭入口：返回、关闭按钮、ESC 和右滑都走这里；返回是否允许立即关闭 */
const requestClose = (): boolean => {
  if (isDirty.value) {
    pendingAction.value = "close"
    discardOpen.value = true
    return false
  }
  open.value = false
  return true
}

/** 继续编辑(放弃确认弹窗) */
const keepEditing = () => {
  discardOpen.value = false
  pendingAction.value = null
}

/** 确认放弃修改并执行挂起的动作 */
const confirmDiscard = () => {
  discardOpen.value = false
  const action = pendingAction.value
  pendingAction.value = null
  mode.value = "view"
  // 关闭请求，或由「编辑」直接进入的取消，都会退出抽屉
  if (action === "close" || enteredInEdit.value) open.value = false
}

/** 保存修改 */
const handleSave = () => {
  if (!props.role || props.isSubmitting) return

  clearErrors()
  const result = validateRoleDraft(draft)
  if (Object.keys(result).length) {
    Object.assign(errors, result)
    return
  }

  const fields = {
    name: draft.name.trim(),
    camp: draft.camp.trim(),
    race: draft.race.trim(),
    tags: composeRoleTags(draft.tags),
  }

  const data: RoleUpdateRequest = { id: props.role.id, ...fields }
  // 状态仅在允许切换且确有变化时提交，与服务端规则保持一致
  if (statusMeta.value?.canEditStatus && draft.status !== props.role.status) data.status = draft.status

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

/** 请求删除当前角色 */
const requestDelete = () => {
  if (!props.role || !statusMeta.value?.canDelete) return
  emit("delete", props.role)
}

/** 打开或切换角色时决定初始形态：列表「编辑」入口直接进入编辑态，其余回到只读详情 */
watch([open, () => props.role?.id], ([visible]) => {
  if (!visible) {
    mode.value = "view"
    enteredInEdit.value = false
    discardOpen.value = false
    wikiOpen.value = false
    pendingAction.value = null
    return
  }

  clearErrors()
  if (props.editOnOpen) {
    startEdit()
    enteredInEdit.value = true
    return
  }

  enteredInEdit.value = false
  mode.value = "view"
})

/** 列表刷新后若角色数据已与草稿一致，说明保存成功，回到只读详情 */
watch(
  () => props.role,
  (next) => {
    if (!next || mode.value !== "edit") return
    const saved =
      next.name === draft.name.trim() &&
      next.camp === draft.camp.trim() &&
      next.race === draft.race.trim() &&
      next.tags === composeRoleTags(draft.tags) &&
      Number(next.status) === Number(draft.status)
    if (saved) {
      mode.value = "view"
      clearErrors()
    }
  }
)
</script>

<template>
  <!-- 移动端：全屏右入抽屉，顶部只保留返回和角色名，Wiki 入口移入正文 -->
  <MobileDrawer v-if="isMobile" v-model:open="open" :title="role?.name ?? '角色详情'" :before-close="requestClose">
    <div class="p-4">
      <p v-if="role" class="text-muted-foreground mb-3 font-mono text-xs">ID #{{ role.id }}</p>

      <RoleFormFields
        v-if="isEdit"
        id-prefix="detail-role"
        :form="draft"
        :errors="errors"
        :is-edit="true"
        :status-meta="statusMeta"
        :camp-options="campOptions"
        :race-options="raceOptions"
      />

      <template v-else-if="role">
        <dl class="space-y-3 text-sm">
          <div class="flex gap-3">
            <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">名称</dt>
            <dd class="min-w-0 flex-1 font-medium break-words">{{ role.name }}</dd>
          </div>
          <div class="flex gap-3">
            <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">阵营</dt>
            <dd class="min-w-0 flex-1 break-words">{{ role.camp }}</dd>
          </div>
          <div class="flex gap-3">
            <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">种族</dt>
            <dd class="min-w-0 flex-1 break-words">{{ role.race }}</dd>
          </div>
          <div class="flex gap-3">
            <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">状态</dt>
            <dd class="min-w-0 flex-1">
              <Badge v-if="statusMeta" variant="outline" :class="statusMeta.badgeClass">{{ statusMeta.label }}</Badge>
              <span v-if="statusMeta" class="text-muted-foreground ml-2 text-xs">{{ statusMeta.description }}</span>
            </dd>
          </div>
          <div class="flex gap-3">
            <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">标签</dt>
            <dd class="min-w-0 flex-1">
              <div v-if="roleTags.length" class="flex flex-wrap gap-1">
                <Badge v-for="tag in roleTags" :key="tag" variant="secondary" class="font-normal">{{ tag }}</Badge>
              </div>
              <span v-else class="text-muted-foreground">-</span>
            </dd>
          </div>
        </dl>

        <Separator class="my-4" />

        <dl class="space-y-3 text-sm">
          <div class="flex gap-3">
            <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">创建时间</dt>
            <dd class="min-w-0 flex-1"><RoleTime :value="role.created_time" :format="timeFormat" /></dd>
          </div>
          <div class="flex gap-3">
            <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">更新时间</dt>
            <dd class="min-w-0 flex-1"><RoleTime :value="role.updated_time" :format="timeFormat" /></dd>
          </div>
        </dl>

        <Button variant="outline" size="sm" class="mt-4 w-full" :disabled="!role" title="在浏览器中打开灰机 wiki 词条" @click="openWiki">
          <BookOpen />
          灰机wiki
        </Button>
      </template>
    </div>

    <template #footer>
      <div class="flex shrink-0 items-center justify-end gap-2 border-t p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        <template v-if="isEdit">
          <Button variant="outline" :disabled="isSubmitting" @click="cancelEdit">取消</Button>
          <Button :disabled="isSubmitting" @click="handleSave">
            <Loader2 v-if="isSubmitting" class="animate-spin" />
            {{ isSubmitting ? "保存中..." : "保存" }}
          </Button>
        </template>
        <template v-else>
          <Button variant="outline" :disabled="!statusMeta?.canEdit" :title="statusMeta?.description" @click="startEditFromDetail">
            <Pencil />
            编辑
          </Button>
          <Button variant="destructive" :disabled="!statusMeta?.canDelete || isSubmitting" :title="statusMeta?.description" @click="requestDelete">
            <Trash2 />
            删除
          </Button>
        </template>
      </div>
    </template>
  </MobileDrawer>

  <Sheet v-else v-model:open="open">
    <SheetContent
      side="right"
      class="gap-0 p-0"
      :class="isMobile ? 'rounded-none' : 'sm:max-w-md'"
      :style="isMobile ? { width: '100%', maxWidth: '100%' } : undefined"
      @interact-outside.prevent="requestClose"
      @escape-key-down.prevent="requestClose"
    >
      <SheetHeader class="flex-row items-start justify-between gap-2 border-b p-4">
        <div class="flex min-w-0 flex-col gap-1.5">
          <SheetTitle class="flex items-center gap-2">
            <span class="truncate">{{ role?.name ?? "角色详情" }}</span>
            <span v-if="isEdit" class="bg-primary/10 text-primary shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium">编辑中</span>
          </SheetTitle>
          <SheetDescription class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span class="font-mono">ID #{{ role?.id ?? "-" }}</span>
          </SheetDescription>
        </div>

        <!-- 右上角操作：灰机 WIKI 词条 -->
        <div class="flex shrink-0 items-center gap-1">
          <Button variant="outline" size="sm" :disabled="!role" title="在浏览器中打开灰机 wiki 词条" @click="openWiki">
            <BookOpen />
            灰机wiki
          </Button>
        </div>
      </SheetHeader>

      <div class="min-h-0 flex-1 overflow-y-auto p-4">
        <!-- 编辑态 -->
        <RoleFormFields
          v-if="isEdit"
          id-prefix="detail-role"
          :form="draft"
          :errors="errors"
          :is-edit="true"
          :status-meta="statusMeta"
          :camp-options="campOptions"
          :race-options="raceOptions"
        />

        <!-- 只读详情 -->
        <template v-else-if="role">
          <dl class="space-y-3 text-sm">
            <div class="flex gap-3">
              <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">名称</dt>
              <dd class="min-w-0 flex-1 font-medium break-words">{{ role.name }}</dd>
            </div>
            <div class="flex gap-3">
              <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">阵营</dt>
              <dd class="min-w-0 flex-1 break-words">{{ role.camp }}</dd>
            </div>
            <div class="flex gap-3">
              <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">种族</dt>
              <dd class="min-w-0 flex-1 break-words">{{ role.race }}</dd>
            </div>
            <div class="flex gap-3">
              <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">状态</dt>
              <dd class="min-w-0 flex-1">
                <Badge v-if="statusMeta" variant="outline" :class="statusMeta.badgeClass">{{ statusMeta.label }}</Badge>
                <span v-if="statusMeta" class="text-muted-foreground ml-2 text-xs">{{ statusMeta.description }}</span>
              </dd>
            </div>
            <div class="flex gap-3">
              <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">标签</dt>
              <dd class="min-w-0 flex-1">
                <div v-if="roleTags.length" class="flex flex-wrap gap-1">
                  <Badge v-for="tag in roleTags" :key="tag" variant="secondary" class="font-normal">{{ tag }}</Badge>
                </div>
                <span v-else class="text-muted-foreground">-</span>
              </dd>
            </div>
          </dl>

          <Separator class="my-4" />

          <!-- 时间信息放在标签下方 -->
          <dl class="space-y-3 text-sm">
            <div class="flex gap-3">
              <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">创建时间</dt>
              <dd class="min-w-0 flex-1"><RoleTime :value="role.created_time" :format="timeFormat" /></dd>
            </div>
            <div class="flex gap-3">
              <dt class="text-muted-foreground w-16 shrink-0 text-xs leading-5">更新时间</dt>
              <dd class="min-w-0 flex-1"><RoleTime :value="role.updated_time" :format="timeFormat" /></dd>
            </div>
          </dl>
        </template>
      </div>

      <!-- 移动端操作按钮置顶(高于角色名)，桌面端保持在底部 -->
      <SheetFooter class="flex-row items-center justify-between gap-2 p-3" :class="isMobile ? 'order-first mt-0 border-b' : 'border-t'">
        <template v-if="isEdit">
          <Button variant="outline" :disabled="isSubmitting" @click="cancelEdit">取消</Button>
          <Button :disabled="isSubmitting" @click="handleSave">
            <Loader2 v-if="isSubmitting" class="animate-spin" />
            {{ isSubmitting ? "保存中..." : "保存" }}
          </Button>
        </template>
        <template v-else>
          <Button variant="outline" @click="requestClose">关闭</Button>
          <div class="flex items-center gap-2">
            <Button variant="outline" :disabled="!statusMeta?.canEdit" :title="statusMeta?.description" @click="startEditFromDetail">
              <Pencil />
              编辑
            </Button>
            <Button variant="destructive" :disabled="!statusMeta?.canDelete || isSubmitting" :title="statusMeta?.description" @click="requestDelete">
              <Trash2 />
              删除
            </Button>
          </div>
        </template>
      </SheetFooter>
    </SheetContent>
  </Sheet>

  <!-- 未保存变更的二次确认 -->
  <Dialog v-model:open="discardOpen">
    <DialogContent class="sm:max-w-sm" @pointer-down-outside.prevent>
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <TriangleAlert class="text-destructive size-4" />
          放弃未保存的修改？
        </DialogTitle>
        <DialogDescription>关闭后本次编辑的内容不会保存，且无法恢复。</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" @click="keepEditing">继续编辑</Button>
        <Button variant="destructive" @click="confirmDiscard">放弃修改</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <!-- 打开灰机 WIKI 的二次确认(与列表行内入口共用) -->
  <RoleWikiDialog v-model:open="wikiOpen" :role="role" />
</template>
