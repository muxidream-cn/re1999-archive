<script setup lang="ts">
import { Loader2, TriangleAlert } from "@lucide/vue"

import { RoleManageItem } from "@app/core/apis/role/type"
import { getRoleStatusMeta } from "@app/core/views/role/config"

const props = defineProps({
  /** 待删除的角色 */
  role: {
    type: Object as PropType<RoleManageItem | null>,
    default: null,
  },
  /** 提交中(用于禁用按钮与防重复提交) */
  isSubmitting: {
    type: Boolean,
    default: false,
  },
})

const open = defineModel<boolean>("open", { default: false })

const emit = defineEmits<{
  /** 确认删除 */
  (e: "confirm", role: RoleManageItem): void
}>()

/** 当前角色的状态元信息 */
const statusMeta = computed(() => (props.role ? getRoleStatusMeta(props.role.status) : null))
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-md" @pointer-down-outside.prevent>
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <TriangleAlert class="text-destructive size-4" />
          删除角色
        </DialogTitle>
        <DialogDescription>后端没有独立的删除接口，将把角色状态置为「已删除」，该角色随后会从列表中消失。</DialogDescription>
      </DialogHeader>

      <div class="space-y-2">
        <p class="text-sm">
          角色：<span class="font-medium">{{ role?.name }}</span
          ><span class="text-muted-foreground"> （ID {{ role?.id }}）</span>
        </p>
        <p class="text-muted-foreground text-xs">
          当前状态：{{ statusMeta?.label ?? "-" }}。删除后该角色不再出现在角色列表中，且无法通过本页面恢复。
        </p>
      </div>

      <DialogFooter>
        <Button variant="outline" :disabled="isSubmitting" @click="open = false">取消</Button>
        <Button variant="destructive" :disabled="isSubmitting" @click="role && emit('confirm', role)">
          <Loader2 v-if="isSubmitting" class="animate-spin" />
          {{ isSubmitting ? "删除中..." : "确认删除" }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
