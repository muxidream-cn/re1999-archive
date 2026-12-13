import { RoleStatusEnum, type RoleStatusType } from "@serverSchema/router/role"
import dayjs from "dayjs"

/** 角色状态的元信息，表格、卡片、抽屉共用同一份判定 */
export interface RoleStatusMeta {
  /** 状态值 */
  value: RoleStatusType
  /** 状态文案 */
  label: string
  /** 状态说明 */
  description: string
  /** 徽章样式 */
  badgeClass: string
  /** 是否允许修改角色信息 */
  canEdit: boolean
  /** 是否允许删除角色(status 置 0) */
  canDelete: boolean
  /** 是否允许在编辑抽屉内修改状态 */
  canEditStatus: boolean
}

/**
 * 角色状态元信息表
 * - 与 app_server 的角色状态规则保持一致：
 *   status=1 可修改可删除；2 可修改不可删除；3 不可修改可删除；4 不可修改不可删除；0 已删除
 * - 服务端以 isAdmin=false 查询列表，status=0 的角色不会返回，故状态筛选只提供 1-4
 */
export const ROLE_STATUS_META: Record<RoleStatusType, RoleStatusMeta> = {
  [RoleStatusEnum.deleted]: {
    value: RoleStatusEnum.deleted,
    label: "已删除",
    description: "该角色已被删除，不再出现在列表中",
    badgeClass: "border-destructive/20 bg-destructive/10 text-destructive dark:bg-destructive/20",
    canEdit: false,
    canDelete: false,
    canEditStatus: false,
  },
  [RoleStatusEnum.editableAndDeletable]: {
    value: RoleStatusEnum.editableAndDeletable,
    label: "正常",
    description: "可修改，也可删除",
    badgeClass: "border-primary/20 bg-primary/10 text-primary",
    canEdit: true,
    canDelete: true,
    canEditStatus: true,
  },
  [RoleStatusEnum.editableOnly]: {
    value: RoleStatusEnum.editableOnly,
    label: "不可删除",
    description: "可修改角色信息，但不可删除",
    badgeClass: "border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400",
    canEdit: true,
    canDelete: false,
    canEditStatus: false,
  },
  [RoleStatusEnum.deletableOnly]: {
    value: RoleStatusEnum.deletableOnly,
    label: "不可修改",
    description: "角色信息已锁定，仅可删除",
    badgeClass: "border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-400",
    canEdit: false,
    canDelete: true,
    // 后端仅接受把 status 改为 0，状态本身不可切换
    canEditStatus: false,
  },
  [RoleStatusEnum.locked]: {
    value: RoleStatusEnum.locked,
    label: "已锁定",
    description: "不可修改，也不可删除",
    badgeClass: "border-border bg-muted text-muted-foreground",
    canEdit: false,
    canDelete: false,
    canEditStatus: false,
  },
}

/**
 * 取状态元信息，未知状态按锁定处理
 * @param status 角色状态
 */
export const getRoleStatusMeta = (status: RoleStatusType): RoleStatusMeta => ROLE_STATUS_META[status] ?? ROLE_STATUS_META[RoleStatusEnum.locked]

/** 可切换的状态值(排除已删除：删除是独立操作，服务端也不会返回 status=0 的角色) */
const SWITCHABLE_STATUS: RoleStatusType[] = [
  RoleStatusEnum.editableAndDeletable,
  RoleStatusEnum.editableOnly,
  RoleStatusEnum.deletableOnly,
  RoleStatusEnum.locked,
]

/** 状态选项(编辑抽屉的 Select，value 为数字) */
export const ROLE_STATUS_SELECT_OPTIONS: Array<{ value: RoleStatusType; label: string }> = SWITCHABLE_STATUS.map((status) => ({
  value: status,
  label: ROLE_STATUS_META[status].label,
}))

/** 状态筛选项(筛选控件要求字符串 value) */
export const ROLE_STATUS_FILTER_OPTIONS: SelectOptionType[] = SWITCHABLE_STATUS.map((status) => ({
  value: String(status),
  label: ROLE_STATUS_META[status].label,
}))

/**
 * 拆分角色标签字符串
 * @param tags 英文逗号分隔的标签字符串
 */
export const splitRoleTags = (tags?: string | null): string[] => {
  if (!tags) return []
  return tags
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
}

/**
 * 合并角色标签：去空格、去空项、去重后用英文逗号拼接
 * @param tags 标签数组
 */
export const composeRoleTags = (tags: Array<string | null | undefined>): string => {
  const unique: string[] = []
  for (const item of tags) {
    const tag = item?.trim()
    if (tag && !unique.includes(tag)) unique.push(tag)
  }
  return unique.join(",")
}

/** 角色表单草稿(新增/编辑、详情抽屉共用) */
export interface RoleDraft {
  /** 角色名称 */
  name: string
  /** 所属阵营 */
  camp: string
  /** 种族 */
  race: string
  /** 标签数组 */
  tags: string[]
  /** 角色状态(仅编辑态生效) */
  status: RoleStatusType
}

/** 生成草稿所需的角色原始字段 */
export interface RoleDraftSource {
  /** 角色名称 */
  name: string
  /** 所属阵营 */
  camp: string
  /** 种族 */
  race: string
  /** 接口返回的英文逗号分隔标签 */
  tags: string
  /** 角色状态 */
  status: RoleStatusType
}

/**
 * 用角色数据生成表单草稿
 * @param role 源角色，为空表示新增
 */
export const createRoleDraft = (role?: RoleDraftSource | null): RoleDraft => ({
  name: role?.name ?? "",
  camp: role?.camp ?? "",
  race: role?.race ?? "",
  tags: splitRoleTags(role?.tags),
  status: role?.status ?? RoleStatusEnum.editableAndDeletable,
})

/**
 * 校验角色表单草稿，规则与服务端 RoleInsertSchema 保持一致
 * @param draft 表单草稿
 * @returns 字段名到错误文案的映射，空对象表示校验通过
 */
export const validateRoleDraft = (draft: RoleDraft): Record<string, string> => {
  const errors: Record<string, string> = {}
  const name = draft.name.trim()
  const camp = draft.camp.trim()
  const race = draft.race.trim()

  if (!name) errors.name = "请输入角色名称"
  else if (name.length > 50) errors.name = "角色名称不能超过 50 个字符"

  if (!camp) errors.camp = "请输入角色所属阵营"
  else if (camp.length > 50) errors.camp = "阵营不能超过 50 个字符"

  if (!race) errors.race = "请输入角色种族"
  else if (race.length > 30) errors.race = "种族不能超过 30 个字符"

  if (composeRoleTags(draft.tags).length > 255) errors.tags = "标签总长度不能超过 255 个字符"

  return errors
}

/** 时间显示格式 */
export const RoleTimeFormat = {
  /** 原始数据(接口返回的 ISO 字符串) */
  raw: "raw",
  /** 格式化为 YYYY-MM-DD HH:mm:ss */
  datetime: "datetime",
  /** 相对时间(由 relative-time-element 渲染) */
  relative: "relative",
} as const

/** 时间显示格式类型 */
export type RoleTimeFormatType = (typeof RoleTimeFormat)[keyof typeof RoleTimeFormat]

/** 时间格式选项(设置面板用) */
export const ROLE_TIME_FORMAT_OPTIONS: Array<{ value: RoleTimeFormatType; label: string; hint: string }> = [
  { value: RoleTimeFormat.raw, label: "原始数据", hint: "接口返回的原始时间字符串" },
  { value: RoleTimeFormat.datetime, label: "日期时间", hint: "格式化为 YYYY-MM-DD HH:mm:ss" },
  { value: RoleTimeFormat.relative, label: "相对时间", hint: "例如「3 天前」" },
]

/**
 * 格式化时间(相对时间分支由 RoleTime 组件交给 relative-time 元素渲染)
 * @param value 原始时间字符串
 * @param format 显示格式
 */
export const formatRoleTime = (value: string | null | undefined, format: RoleTimeFormatType): string => {
  if (!value) return "-"
  if (format !== RoleTimeFormat.datetime) return value

  const time = dayjs(value)
  return time.isValid() ? time.format("YYYY-MM-DD HH:mm:ss") : value
}

/**
 * 判断时间字符串能否被解析(用于决定是否渲染 relative-time，避免非法值触发元素内部报错)
 * @param value 原始时间字符串
 */
export const isValidRoleTime = (value?: string | null): boolean => Boolean(value) && dayjs(value).isValid()

/** 角色表格列定义(actions 为操作列，恒在最后，同样受列显隐控制) */
export const ROLE_COLUMNS = [
  { key: "id", label: "ID", required: false, defaultVisible: false },
  { key: "name", label: "名称", required: true, defaultVisible: true },
  { key: "camp", label: "阵营", required: false, defaultVisible: true },
  { key: "race", label: "种族", required: false, defaultVisible: true },
  { key: "tags", label: "标签", required: false, defaultVisible: true },
  { key: "status", label: "状态", required: false, defaultVisible: false },
  { key: "created_time", label: "创建时间", required: false, defaultVisible: false },
  { key: "updated_time", label: "更新时间", required: false, defaultVisible: false },
  { key: "actions", label: "操作", required: false, defaultVisible: false },
] as const

/** 操作列的 key(渲染分支与列宽单独处理) */
export const ROLE_ACTION_COLUMN_KEY = "actions" satisfies RoleColumnKey

/** 角色表格列的 key */
export type RoleColumnKey = (typeof ROLE_COLUMNS)[number]["key"]

/** 列显示配置 */
export type RoleColumnVisibility = Record<RoleColumnKey, boolean>

/** 列设置项(含当前是否可见) */
export interface RoleColumnOption {
  key: RoleColumnKey
  label: string
  /** 是否为必选列(名称列不可关闭) */
  required: boolean
  visible: boolean
}

/** 列显隐默认值 */
export const DEFAULT_ROLE_COLUMN_VISIBILITY: RoleColumnVisibility = ROLE_COLUMNS.reduce(
  (acc, column) => ({ ...acc, [column.key]: column.defaultVisible }),
  {} as RoleColumnVisibility
)

/** 移动端卡片中最多展示的标签数，超出显示 +N(表格列改为按实际宽度自适应，不再使用该常量) */
export const ROLE_TAG_DISPLAY_LIMIT = 2

/** 表格内标签徽标之间的水平间距(px)，对应 `gap-1` */
export const ROLE_TAG_GAP = 4

/** 测量「+N」徽标宽度时使用的参照文本(取较大的位数，保证预留空间足够) */
export const ROLE_TAG_OVERFLOW_SAMPLE = "+99"

/**
 * 表格列宽(px)，"auto" 表示自适应剩余宽度
 * - 标签列长度差异大，交给它吃掉剩余空间，其余列固定宽度避免整表抖动
 */
export const ROLE_COLUMN_WIDTHS: Record<RoleColumnKey, number | "auto"> = {
  id: 96,
  name: 200,
  camp: 160,
  race: 160,
  tags: "auto",
  status: 120,
  created_time: 200,
  updated_time: 200,
  actions: 100,
}

/** 操作列固定宽度(px)，与 ROLE_COLUMN_WIDTHS.actions 保持一致 */
export const ROLE_ACTION_COLUMN_WIDTH = ROLE_COLUMN_WIDTHS.actions as number

/**
 * 每页条数可选项
 * - value 为 0 表示不分页，一次性展示全部筛选结果
 */
export const ROLE_PAGE_SIZE_ITEMS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: "不分页" },
  { value: 10, label: "10 条/页" },
  { value: 20, label: "20 条/页" },
  { value: 50, label: "50 条/页" },
  { value: 100, label: "100 条/页" },
]

/** 合法的每页条数取值(含 0，0 表示不分页) */
export const ROLE_PAGE_SIZE_VALUES: ReadonlyArray<number> = ROLE_PAGE_SIZE_ITEMS.map((item) => item.value)

/** 默认每页条数 */
export const DEFAULT_ROLE_PAGE_SIZE = 20

/**
 * 把任意来源的列显隐配置纠正为合法值
 * - 未知列 key 直接丢弃；必选列强制为 true
 * @param value 待纠正的配置
 */
export const normalizeColumnVisibility = (value?: Partial<Record<string, unknown>> | null): RoleColumnVisibility => {
  const result = { ...DEFAULT_ROLE_COLUMN_VISIBILITY }
  if (!value) return result

  for (const column of ROLE_COLUMNS) {
    const stored = value[column.key]
    result[column.key] = column.required ? true : typeof stored === "boolean" ? stored : column.defaultVisible
  }
  return result
}
