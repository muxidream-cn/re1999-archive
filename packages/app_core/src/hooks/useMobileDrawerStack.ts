/**
 * 移动端右抽屉的返回顺序。
 *
 * 只登记全屏右抽屉；确认弹窗、下拉选择等短浮层由手势控制器按打开状态阻断，
 * 不进入这里，避免一次右滑越过确认或直接退掉两层。
 */
interface MobileDrawerEntry {
  id: number
  /** 通过对应的返回入口请求关闭，内部仍会执行关闭守卫 */
  close: () => void
}

const entries: MobileDrawerEntry[] = []
let nextId = 0

/**
 * 登记一个已打开的右抽屉
 * @param close 请求关闭该抽屉的函数
 * @returns 注销函数，关闭或卸载时调用
 */
export const registerMobileDrawer = (close: () => void): (() => void) => {
  const entry = { id: ++nextId, close }
  entries.push(entry)
  return () => {
    const index = entries.findIndex((item) => item.id === entry.id)
    if (index >= 0) entries.splice(index, 1)
  }
}

/** 当前是否存在打开的右抽屉 */
export const hasOpenMobileDrawer = () => entries.length > 0

/** 请求关闭最上层的右抽屉 */
export const closeTopMobileDrawer = () => {
  entries.at(-1)?.close()
}

/** 清空登记（路由切换等场景兜底，正常关闭和卸载会自行注销） */
export const clearMobileDrawers = () => {
  entries.splice(0, entries.length)
}
