/** 主窗口关闭行为：最小化到托盘 / 直接退出 */
export type AppCloseBehavior = "minimize" | "exit"

/** 主程序窗口行为适配器：托盘关闭行为、托盘菜单跳转与窗口挂起通知 */
export interface AppWindowAdapter {
  /** 当前平台是否支持系统托盘与窗口挂起能力 */
  supported: boolean
  /**
   * 同步主窗口关闭行为到宿主
   * @param behavior 关闭按钮行为
   */
  setCloseBehavior: (behavior: AppCloseBehavior) => Promise<void>
  /**
   * 同步关闭主窗口时是否弹窗询问到宿主
   * @param ask 是否每次都询问
   */
  setCloseAsk: (ask: boolean) => Promise<void>
  /**
   * 前端弹窗确认后执行关闭动作（最小化到托盘或退出）
   * @param behavior 用户选择的关闭行为
   */
  confirmClose: (behavior: AppCloseBehavior) => Promise<void>
  /**
   * 同步 Live2D 资源根目录到宿主（供托盘列出本地已有模型）
   * @param root 资源根目录路径
   */
  setLive2DResourceRoot: (root: string) => Promise<void>
  /**
   * 订阅主窗口关闭请求（宿主已阻止默认关闭，需前端弹窗询问后确认）
   * @param handler 关闭请求回调
   * @returns 取消订阅函数
   */
  subscribeCloseRequested: (handler: () => void) => Promise<() => void>
  /**
   * 订阅托盘菜单发起的路由跳转
   * @param handler 目标路由路径
   * @returns 取消订阅函数
   */
  subscribeNavigate: (handler: (path: string) => void) => Promise<() => void>
  /**
   * 订阅主窗口挂起状态变化（隐藏到托盘 / 最小化）
   * @param handler suspended 为 true 表示窗口不可见，应释放渲染性能
   * @returns 取消订阅函数
   */
  subscribeSuspended: (handler: (suspended: boolean) => void) => Promise<() => void>
}
