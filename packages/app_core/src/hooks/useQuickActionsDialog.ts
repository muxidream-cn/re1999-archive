import { ref } from "vue"

/** 便捷功能配置弹层的全局开关（设置入口与顶部右键菜单共用，弹层在 App 根部全局渲染） */
const dialogOpen = ref(false)

/** 便捷功能配置弹层的共享状态 */
export default function useQuickActionsDialog() {
  /** 打开便捷功能配置弹层 */
  const openQuickActionsDialog = () => {
    dialogOpen.value = true
  }

  return { dialogOpen, openQuickActionsDialog }
}
