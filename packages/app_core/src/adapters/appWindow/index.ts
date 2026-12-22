import type { AppCloseBehavior, AppWindowAdapter } from "./type"

export type { AppCloseBehavior, AppWindowAdapter } from "./type"

const noopUnsubscribe = () => undefined

/** Web / 移动端默认实现：不支持系统托盘，相关调用全部忽略 */
const fallbackAdapter: AppWindowAdapter = {
  supported: false,
  setCloseBehavior: async () => undefined,
  setCloseAsk: async () => undefined,
  confirmClose: async () => undefined,
  setLive2DResourceRoot: async () => undefined,
  subscribeCloseRequested: async () => noopUnsubscribe,
  subscribeNavigate: async () => noopUnsubscribe,
  subscribeSuspended: async () => noopUnsubscribe,
}

let AppWindow: AppWindowAdapter | null = null

export const configureAppWindow = (adapter: AppWindowAdapter) => {
  AppWindow = adapter
}

const getAppWindowAdapter = () => AppWindow ?? fallbackAdapter

/** 当前平台是否支持主窗口托盘与挂起能力 */
export const isAppWindowSupported = () => getAppWindowAdapter().supported

/**
 * 同步主窗口关闭行为到宿主
 * @param behavior 最小化到托盘或直接退出
 */
export const setAppCloseBehavior = (behavior: AppCloseBehavior) => getAppWindowAdapter().setCloseBehavior(behavior)

/**
 * 同步关闭主窗口时是否弹窗询问到宿主
 * @param ask 是否每次都询问
 */
export const setAppCloseAsk = (ask: boolean) => getAppWindowAdapter().setCloseAsk(ask)

/**
 * 前端弹窗确认后执行关闭动作
 * @param behavior 用户选择的关闭行为
 */
export const confirmAppClose = (behavior: AppCloseBehavior) => getAppWindowAdapter().confirmClose(behavior)

/**
 * 同步 Live2D 资源根目录到宿主（供托盘列出本地已有模型）
 * @param root 资源根目录路径
 */
export const setLive2DResourceRoot = (root: string) => getAppWindowAdapter().setLive2DResourceRoot(root)

/**
 * 订阅主窗口关闭请求（宿主已阻止默认关闭，需前端弹窗询问后确认）
 * @param handler 关闭请求回调
 */
export const subscribeAppCloseRequested = (handler: () => void) => getAppWindowAdapter().subscribeCloseRequested(handler)

/**
 * 订阅托盘菜单发起的路由跳转
 * @param handler 目标路由路径
 */
export const subscribeAppNavigate = (handler: (path: string) => void) => getAppWindowAdapter().subscribeNavigate(handler)

/**
 * 订阅主窗口挂起状态变化
 * @param handler suspended 为 true 表示应释放渲染性能
 */
export const subscribeAppSuspended = (handler: (suspended: boolean) => void) => getAppWindowAdapter().subscribeSuspended(handler)
