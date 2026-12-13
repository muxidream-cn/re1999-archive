import { RoleAllItemType, RoleDiffItemType, RoleInsertType, RoleListGetType, RoleUpdateType } from "@serverSchema/router/role"

export type RoleDiffItem = RoleDiffItemType
export type RoleAllItem = RoleAllItemType
export type RoleInfoItemRequest = RoleListGetType

export type RoleList = Array<RoleDiffItem> | Array<RoleAllItem>

export type RoleInfoItemResponse = {
  role_list: RoleList
}

/**
 * 角色管理页使用的完整角色信息
 * - `field_type=all` 分支在 app_server 的 `getInfoList` 中未限制 attributes，
 *   Sequelize 模型含 created_time / updated_time，JSON 序列化后为 ISO 字符串
 * - 共享的 `RoleAllItemSchema` 未声明这两个字段，故在本地类型中补齐(不改 schema/server)
 */
export type RoleManageItem = RoleAllItem & {
  /** 创建时间(ISO 字符串) */
  created_time: string
  /** 更新时间(ISO 字符串) */
  updated_time: string
}

/** 全部角色完整信息的响应数据(type=all & field_type=all) */
export type RoleAllInfoResponse = {
  role_list: Array<RoleManageItem>
}

/** 新增角色的请求体 */
export type RoleCreateRequest = RoleInsertType

/** 修改角色的请求体：id 必填，其余字段按需提交 */
export type RoleUpdateRequest = RoleUpdateType & {
  id: number
}

/** 新增角色的响应数据 */
export type RoleCreateResponse = {
  role_id: number
}
