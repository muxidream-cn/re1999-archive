/**
 * 移动端右抽屉的返回顺序。
 *
 * 登记全屏右抽屉和移动端对话框；下拉选择等短浮层由手势控制器按打开状态阻断，
 * 不进入这里，避免一次右滑越过确认或直接退掉两层。
 *
 * 每打开一层都会在浏览器历史里压入一个带自身 id 的条目：
 * Android 返回键、移动端浏览器的返回手势、桌面 WebView 的后退操作都会先命中这个条目并触发
 * popstate，由这里按「最上层优先」关闭；界面上的返回、Escape、遮罩与右滑关闭时，如果该条目
 * 仍在当前历史位置，则同步退掉它，保证三端的行为一致，也不会在历史里留下空条目。
 */
interface MobileDrawerEntry {
  id: number
  /** 通过对应的返回入口请求关闭，内部仍会执行关闭守卫；返回是否真正关闭 */
  close: () => boolean | void | Promise<boolean | void>
}

const entries: MobileDrawerEntry[] = []
let nextId = 0

/** 历史条目中保存抽屉 id 的字段，与 vue-router 写入的 state 字段合并共存 */
const DRAWER_HISTORY_KEY = "__mobileDrawerId"

/** 读取当前历史条目所属的抽屉 id */
const readHistoryDrawerId = (): number | null => {
  const state = window.history.state as Record<string, unknown> | null
  const id = state?.[DRAWER_HISTORY_KEY]
  return typeof id === "number" ? id : null
}

/**
 * 压入一个属于指定抽屉的历史条目，保留 vue-router 的 state 字段
 * @param id 抽屉编号
 */
const pushDrawerHistory = (id: number) => {
  const current = window.history.state
  const state =
    current && typeof current === "object"
      ? { ...(current as Record<string, unknown>), [DRAWER_HISTORY_KEY]: id }
      : { [DRAWER_HISTORY_KEY]: id }
  window.history.pushState(state, "")
}

/**
 * 从栈中移除指定抽屉
 * @param entry 待移除的登记项
 */
const removeEntry = (entry: MobileDrawerEntry) => {
  const index = entries.findIndex((item) => item.id === entry.id)
  if (index >= 0) entries.splice(index, 1)
}

/**
 * 系统返回 / 浏览器或桌面 WebView 的后退：关闭一层抽屉。
 * 若关闭被守卫拒绝，抽屉仍保持打开，需要把刚被退回的历史条目补回来。
 */
const closeTopFromHistory = async () => {
  const top = entries.at(-1)
  if (!top || readHistoryDrawerId() === top.id) return
  const closed = await top.close()
  if (closed === false && entries.includes(top)) {
    pushDrawerHistory(top.id)
    return
  }
  // 关闭成功后立刻出栈，避免连续返回时第二次 popstate 仍命中同一层
  removeEntry(top)
}

/** 串行处理连续到达的 popstate，避免并发关闭同一层 */
let historyQueue = Promise.resolve()

const handlePopState = () => {
  historyQueue = historyQueue.then(closeTopFromHistory).catch(() => undefined)
}

window.addEventListener("popstate", handlePopState)

/**
 * 登记一个已打开的右抽屉/移动端对话框
 * @param close 请求关闭该层的函数
 * @returns 注销函数，关闭或卸载时调用
 */
export const registerMobileDrawer = (close: () => boolean | void | Promise<boolean | void>): (() => void) => {
  const entry: MobileDrawerEntry = { id: ++nextId, close }
  entries.push(entry)
  pushDrawerHistory(entry.id)

  let active = true
  return () => {
    if (!active) return
    active = false
    removeEntry(entry)
    // 由界面操作或组件卸载关闭时，历史条目还在当前位置，需要同步退回；
    // 系统返回触发的关闭，历史已经由浏览器退回，不重复操作
    if (readHistoryDrawerId() === entry.id) window.history.back()
  }
}

/** 当前是否存在打开的右抽屉 */
export const hasOpenMobileDrawer = () => entries.length > 0

/** 请求关闭最上层的右抽屉 */
export const closeTopMobileDrawer = () => {
  void entries.at(-1)?.close()
}

/** 清空登记（路由切换等场景兜底，正常关闭和卸载会自行注销） */
export const clearMobileDrawers = () => {
  entries.splice(0, entries.length)
}
