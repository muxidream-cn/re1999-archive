import momo from "@app/core/apis"
import { Role } from "@app/core/apis/path"

import { RoleAllInfoResponse, RoleCreateRequest, RoleCreateResponse, RoleInfoItemRequest, RoleInfoItemResponse, RoleUpdateRequest } from "./type"

/**获取版本列表信息 */
const api_get_role_info = async (params: RoleInfoItemRequest) => momo.get<RoleInfoItemResponse>(Role.info, params)

/**
 * 获取全部角色的完整信息(含 status)
 * - 服务端只支持 type / field_type 两个查询参数，固定取 all 以便本地做多维筛选
 * - 非管理员身份下服务端已排除 status=0 的角色
 */
const api_get_role_all_info = async () => momo.get<RoleAllInfoResponse>(Role.info, { params: { type: "all", field_type: "all" } })

/**新增角色 */
const api_post_role_create = async (data: RoleCreateRequest) => momo.post<RoleCreateResponse>(Role.create, data)

/**修改角色(将 status 置 0 即为删除) */
const api_post_role_update = async (data: RoleUpdateRequest) => momo.post<null>(Role.update, data)

export { api_get_role_info, api_get_role_all_info, api_post_role_create, api_post_role_update }
