import { defineStore } from "pinia"

import {
  DEFAULT_ROLE_COLUMN_VISIBILITY,
  DEFAULT_ROLE_PAGE_SIZE,
  normalizeColumnVisibility,
  ROLE_COLUMNS,
  ROLE_PAGE_SIZE_VALUES,
  ROLE_TIME_FORMAT_OPTIONS,
  RoleTimeFormat,
  type RoleColumnKey,
  type RoleColumnVisibility,
  type RoleTimeFormatType,
} from "@app/core/views/role/config"

/** 表格设置的持久化 key(与历史版本保持一致，便于直接迁移旧数据) */
export const ROLE_PREFS_STORAGE_KEY = "role-manage:prefs"

/** 角色管理页的表格设置 */
export interface RoleTablePrefs {
  /** 列显隐 */
  columns: RoleColumnVisibility
  /** 时间显示格式 */
  timeFormat: RoleTimeFormatType
  /** 每页条数，0 表示不分页 */
  pageSize: number
}

/** 生成表格设置默认值 */
export const createRoleTablePrefs = (): RoleTablePrefs => ({
  columns: { ...DEFAULT_ROLE_COLUMN_VISIBILITY },
  timeFormat: RoleTimeFormat.relative,
  pageSize: DEFAULT_ROLE_PAGE_SIZE,
})

/** 角色管理页的页面级状态：表格设置(长期) + 筛选区折叠状态(会话级) */
export const roleManage = () => {
  /** 筛选区是否收起(收起后仍保留已选筛选条件) */
  const filterCollapsed = ref(false)

  const defaults = createRoleTablePrefs()
  /** 列显隐 */
  const columns = ref<RoleColumnVisibility>(defaults.columns)
  /** 时间显示格式 */
  const timeFormat = ref<RoleTimeFormatType>(defaults.timeFormat)
  /** 每页条数，0 表示不分页 */
  const pageSize = ref<number>(defaults.pageSize)

  /**
   * 切换某列显隐(必选列忽略)
   * @param key 列 key
   * @param visible 是否显示
   */
  const setColumnVisible = (key: RoleColumnKey, visible: boolean) => {
    if (ROLE_COLUMNS.find((item) => item.key === key)?.required) return
    columns.value[key] = visible
  }

  /** 纠正持久化数据中的历史/异常值(未知列 key、越界条数、非法时间格式) */
  const normalizePrefs = () => {
    columns.value = normalizeColumnVisibility(columns.value)
    if (!ROLE_TIME_FORMAT_OPTIONS.some((item) => item.value === timeFormat.value)) timeFormat.value = RoleTimeFormat.relative
    if (!ROLE_PAGE_SIZE_VALUES.includes(pageSize.value)) pageSize.value = DEFAULT_ROLE_PAGE_SIZE
  }

  /** 还原表格设置默认值(不影响筛选区折叠状态与已选条件) */
  const resetPrefs = () => {
    const next = createRoleTablePrefs()
    columns.value = next.columns
    timeFormat.value = next.timeFormat
    pageSize.value = next.pageSize
  }

  /**
   * 迁移旧版本持久化数据
   * - 旧版用 `paginationEnabled: false` 表示关闭分页，语义已合并为 `pageSize = 0`
   * - 迁移需在写回前完成，否则旧字段会被 persist 覆盖丢失
   */
  const migrateLegacyPrefs = () => {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(ROLE_PREFS_STORAGE_KEY)
    if (raw?.includes('"paginationEnabled":false') && pageSize.value !== 0) pageSize.value = 0
    normalizePrefs()
  }

  return {
    filterCollapsed,
    columns,
    timeFormat,
    pageSize,
    setColumnVisible,
    normalizePrefs,
    migrateLegacyPrefs,
    resetPrefs,
  }
}

/** 角色管理页状态：表格设置持久化到 localStorage，筛选折叠状态持久化到 sessionStorage */
export const useRoleManageStore = defineStore("RoleManageStore", roleManage, {
  persist: [
    {
      key: ROLE_PREFS_STORAGE_KEY,
      pick: ["columns", "timeFormat", "pageSize"],
      storage: localStorage,
      afterHydrate: (context) => {
        ;(context.store as unknown as ReturnType<typeof roleManage>).migrateLegacyPrefs()
      },
    },
    {
      // 两个持久化条目必须使用不同 key，否则会互相覆盖
      key: "RoleManageStore",
      pick: ["filterCollapsed"],
      storage: sessionStorage,
    },
  ],
})
