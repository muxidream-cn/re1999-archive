<template>
  <AppContextMenu>
    <div>
      <Toaster position="bottom-right" />
      <Live2DDownloadOverlay />
      <CloseBehaviorDialog v-model:open="closeDialogOpen" />
      <QuickActionsDialog />
      <div id="app-container">
        <AppSidebar />
      </div>
    </div>
  </AppContextMenu>
</template>

<script setup lang="ts">
import { getCurrentInstance, onBeforeUnmount, onMounted, shallowRef } from "vue"
import { useRouter } from "vue-router"

import { subscribeAppCloseRequested, subscribeAppNavigate, subscribeAppSuspended } from "@app/core/adapters/appWindow"
import CloseBehaviorDialog from "@app/core/components/custom/CloseBehaviorDialog.vue"
import AppContextMenu from "@app/core/components/custom/context-menu/AppContextMenu.vue"
import { initUpdateDialog } from "@app/core/components/custom/updater"
import AppSidebar from "@app/core/components/sidebar/Index.vue"
import useSettings from "@app/core/hooks/useSettings"
import { autoStartLive2DPet, ensureDefaultLive2DResourcePath } from "@app/core/utils/live2dSettings"
import { ensureDefaultRecognitionResourcePath } from "@app/core/utils/recognitionSettings"
import { setWindowSuspended } from "@app/core/utils/windowActivity"
import Live2DDownloadOverlay from "@app/core/views/live2d/components/Live2DDownloadOverlay.vue"
import QuickActionsDialog from "@app/core/views/settings/components/QuickActionsDialog.vue"
import { Toaster } from "@shadcn/ui/sonner"

// 启动时把持久化的组件透明度 / 容器颜色同步写回 CSS 变量，避免首屏闪烁
useSettings().applyStartupSettings()
// Live2D 未配置资源目录时，默认使用程序设置目录下的 live2d 子文件夹
ensureDefaultLive2DResourcePath()
// 角色识别未配置资源目录时，补全程序本地数据目录下的 recognition 默认路径
void ensureDefaultRecognitionResourcePath()
// 开启“桌宠随程序启动”时自动打开默认桌宠
void autoStartLive2DPet()
// 载入更新弹窗组件并及进行一次更新
initUpdateDialog(getCurrentInstance()?.appContext)

const router = useRouter()
const closeDialogOpen = shallowRef(false)
let unlistenCloseRequested: (() => void) | null = null
let unlistenNavigate: (() => void) | null = null
let unlistenSuspended: (() => void) | null = null

// 托盘菜单跳转、关闭询问与主窗口挂起（隐藏到托盘 / 最小化时释放渲染性能）
onMounted(async () => {
  try {
    unlistenCloseRequested = await subscribeAppCloseRequested(() => {
      closeDialogOpen.value = true
    })
  } catch (error) {
    console.warn("初始化主窗口关闭询问订阅失败", error)
  }
  try {
    unlistenNavigate = await subscribeAppNavigate((path) => {
      void router.push(path)
    })
    unlistenSuspended = await subscribeAppSuspended((suspended) => setWindowSuspended(suspended))
  } catch (error) {
    console.warn("初始化主窗口托盘事件订阅失败", error)
  }
})

onBeforeUnmount(() => {
  unlistenCloseRequested?.()
  unlistenCloseRequested = null
  unlistenNavigate?.()
  unlistenNavigate = null
  unlistenSuspended?.()
  unlistenSuspended = null
})
</script>

<style scoped>
#app-container {
  position: relative;
  text-align: center;
  overflow: hidden;
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  background-attachment: fixed;
}

/* 实际背景层 */
#app-container::before {
  content: "";
  position: absolute;
  height: 100%;
  width: 100%;
  top: 0;
  left: 0;

  /* 继承上层背景 */
  background-image: inherit;
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  background-attachment: fixed;

  /* 模糊 */
  /* filter: blur(1px); */
}

.page-container::before {
  content: "";
  position: absolute;
  height: 100%;
  width: 100%;
  background-color: transparent;
  z-index: 999;
}
</style>
