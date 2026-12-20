import { ref } from "vue"

/** 主窗口是否处于挂起状态（隐藏到托盘或最小化） */
const windowSuspended = ref(false)

/** 读取主窗口挂起状态（供渲染组件暂停动画循环） */
export const useWindowSuspended = () => windowSuspended

/**
 * 切换主窗口挂起状态：暂停 CSS 动画，并由组件停止主动渲染以释放性能
 * @param suspended 是否挂起
 */
export const setWindowSuspended = (suspended: boolean) => {
  windowSuspended.value = suspended
  if (typeof document === "undefined") return
  document.documentElement.classList.toggle("app-suspended", suspended)
}
