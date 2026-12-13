import { useRoleManageStore } from "@app/core/stores/useRoleManageStore"
import {
  DEFAULT_ROLE_PAGE_SIZE,
  ROLE_COLUMNS,
  ROLE_PAGE_SIZE_VALUES,
  ROLE_TIME_FORMAT_OPTIONS,
  type RoleColumnKey,
  type RoleColumnOption,
  RoleTimeFormat,
  type RoleTimeFormatType,
} from "@app/core/views/role/config"

/**
 * 表格设置门面
 * - 数据真源在 `useRoleManageStore`(localStorage 持久化)，这里只做读写适配与兜底校验
 * - 页内只应在 Index.vue 调用一次，其余组件通过 props / v-model 接收
 */
export default function () {
  const store = useRoleManageStore()

  /** 列设置项(含当前是否可见) */
  const columnOptions = computed<RoleColumnOption[]>(() =>
    ROLE_COLUMNS.map((column) => ({
      key: column.key,
      label: column.label,
      required: column.required,
      visible: column.required || Boolean(store.columns[column.key]),
    }))
  )

  /** 当前可见列的 key 列表 */
  const visibleColumnKeys = computed<RoleColumnKey[]>(() => columnOptions.value.filter((item) => item.visible).map((item) => item.key))

  /**
   * 切换某列的显示状态(必选列忽略)
   * @param key 列 key
   * @param visible 是否显示
   */
  const setColumnVisible = (key: RoleColumnKey, visible: boolean) => {
    store.setColumnVisible(key, visible)
  }

  /** 时间显示格式 */
  const timeFormat = computed<RoleTimeFormatType>({
    get: () => store.timeFormat,
    set: (value) => {
      store.timeFormat = ROLE_TIME_FORMAT_OPTIONS.some((item) => item.value === value) ? value : RoleTimeFormat.relative
    },
  })

  /** 每页条数(0 表示不分页) */
  const pageSize = computed<number>({
    get: () => store.pageSize,
    set: (value) => {
      store.pageSize = ROLE_PAGE_SIZE_VALUES.includes(value) ? value : DEFAULT_ROLE_PAGE_SIZE
    },
  })

  /** 还原表格设置默认值 */
  const resetPrefs = () => {
    store.resetPrefs()
  }

  return {
    columnOptions,
    visibleColumnKeys,
    setColumnVisible,
    timeFormat,
    pageSize,
    resetPrefs,
  }
}
