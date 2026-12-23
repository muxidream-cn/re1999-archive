<script setup lang="ts">
import { BookOpen, CircleAlert } from "@lucide/vue"

import { openUrl } from "@app/core/adapters/utils"
import { RoleManageItem } from "@app/core/apis/role/type"

const props = defineProps({
  /** 待打开词条的角色 */
  role: {
    type: Object as PropType<RoleManageItem | null>,
    default: null,
  },
})

const open = defineModel<boolean>("open", { default: false })

/** 灰机 wiki 的角色词条地址前缀 */
const WIKI_BASE_URL = "https://res1999.huijiwiki.com/wiki/"

/** 灰机 wiki 的「其他角色一览」地址(已编码，直接使用) */
const WIKI_OTHER_ROLES_URL = "https://res1999.huijiwiki.com/wiki/%E5%85%B6%E4%BB%96%E8%A7%92%E8%89%B2%E4%B8%80%E8%A7%88"

/** 打开当前角色的 wiki 词条 */
const openWikiEntry = () => {
  if (props.role) void openUrl(`${WIKI_BASE_URL}${encodeURIComponent(props.role.name)}`)
  open.value = false
}

/** 打开「其他角色一览」 */
const openOtherRoles = () => {
  void openUrl(WIKI_OTHER_ROLES_URL)
  open.value = false
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-sm" @pointer-down-outside.prevent>
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2 text-lg">
          <BookOpen class="size-6" />
          将打开灰机 WIKI 词条：{{ role?.name }}
        </DialogTitle>
        <DialogDescription class="flex items-center gap-1"
          ><CircleAlert class="size-4 shrink-0" />灰机 WIKI 为外部站点，不保证该页面有词条。</DialogDescription
        >
      </DialogHeader>

      <div>
        <p class="sm">如果是自机角色或重要剧情角色，一般情况下有该词条。</p>
        <p class="sm">如果是NPC，请选择下方“其他角色”。</p>
      </div>
      <DialogFooter class="flex-row flex-wrap justify-end gap-2">
        <Button variant="outline" @click="open = false">取消</Button>
        <Button variant="outline" @click="openOtherRoles">其他角色</Button>
        <Button @click="openWikiEntry">继续打开</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
