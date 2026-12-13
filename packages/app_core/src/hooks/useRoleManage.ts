import { RoleStatusEnum } from "@serverSchema/router/role"
import { refDebounced } from "@vueuse/core"
import { toast } from "vue-sonner"

import { api_get_role_all_info, api_post_role_create, api_post_role_update } from "@app/core/apis/role"
import { RoleCreateRequest, RoleManageItem, RoleUpdateRequest } from "@app/core/apis/role/type"
import { errorMsg } from "@app/core/utils/system"
import { DEFAULT_ROLE_PAGE_SIZE, ROLE_STATUS_FILTER_OPTIONS } from "@app/core/views/role/config"

/** 关键字防抖时长(ms) */
const KEYWORD_DEBOUNCE = 150

/** 角色管理页的可选配置(支持传入 ref/computed/getter) */
export interface UseRoleManageOptions {
  /** 每页条数，0 表示不分页 */
  pageSize?: MaybeRefOrGetter<number>
}

/**
 * 从角色列表中去重出某一字段的筛选项
 * @param list 角色列表
 * @param getter 取值函数
 */
const buildOptions = (list: RoleManageItem[], getter: (item: RoleManageItem) => string): SelectOptionType[] => {
  const values = new Set<string>()
  for (const item of list) {
    const value = getter(item)?.trim()
    if (value) values.add(value)
  }
  return [...values].sort((a, b) => a.localeCompare(b, "zh-Hans-CN")).map((value) => ({ value, label: value }))
}

/**
 * 保留仍然有效的已选项(列表变化后清理失效的筛选值)
 * @param selected 已选项
 * @param options 当前可用选项
 */
const keepAvailable = (selected: SelectOptionType[], options: SelectOptionType[]): SelectOptionType[] => {
  if (!selected.length) return selected
  const available = new Set(options.map((item) => String(item.value)))
  const result = selected.filter((item) => available.has(String(item.value)))
  return result.length === selected.length ? selected : result
}

/**
 * 角色管理页的页级状态与副作用
 * - 只发一次 GET /role/info?type=all&field_type=all，名/阵营/种族/状态的筛选与分页全部在本地完成
 * - 不复用 useRoleStore：该 store 持久化且只存 diff 字段，被壁纸检索链路依赖
 * @param options 分页配置(可传入 ref/computed/getter)
 */
export default function (options: UseRoleManageOptions = {}) {
  /** 每页条数(0 表示不分页) */
  const pageSize = computed(() => Math.max(0, toValue(options.pageSize) ?? DEFAULT_ROLE_PAGE_SIZE))
  /** 是否启用本地分页(仅由 pageSize 派生，0 即不分页) */
  const paginationEnabled = computed(() => pageSize.value > 0)

  /** 角色全量列表 */
  const roleList = ref<RoleManageItem[]>([])
  /** 列表加载态 */
  const isLoading = ref(false)
  /** 表单提交态 */
  const isSubmitting = ref(false)
  /** 当前页码(从 1 开始) */
  const page = ref(1)

  /** 关键字(匹配名称与标签) */
  const keyword = ref("")
  /** 阵营筛选 */
  const campSelect = ref<SelectOptionType[]>([])
  /** 种族筛选 */
  const raceSelect = ref<SelectOptionType[]>([])
  /** 状态筛选 */
  const statusSelect = ref<SelectOptionType[]>([])

  const keywordFilter = refDebounced(keyword, KEYWORD_DEBOUNCE)

  /** 阵营选项 */
  const campOptions = computed(() => buildOptions(roleList.value, (item) => item.camp))
  /** 种族选项 */
  const raceOptions = computed(() => buildOptions(roleList.value, (item) => item.race))
  /** 状态选项(服务端不返回 status=0，故只提供 1-4) */
  const statusOptions = computed(() => ROLE_STATUS_FILTER_OPTIONS)

  /** 是否有生效中的筛选条件 */
  const hasActiveFilter = computed(
    () => Boolean(keyword.value.trim()) || campSelect.value.length > 0 || raceSelect.value.length > 0 || statusSelect.value.length > 0
  )

  /** 过滤后的角色列表 */
  const filteredList = computed(() => {
    const kw = keywordFilter.value.trim().toLowerCase()
    const camps = new Set(campSelect.value.map((item) => String(item.value)))
    const races = new Set(raceSelect.value.map((item) => String(item.value)))
    const statuses = new Set(statusSelect.value.map((item) => Number(item.value)))

    return roleList.value.filter((item) => {
      if (camps.size && !camps.has(item.camp)) return false
      if (races.size && !races.has(item.race)) return false
      // 服务端以 TINYINT 返回状态，这里统一转 number，避免字符串状态漏筛
      if (statuses.size && !statuses.has(Number(item.status))) return false
      if (!kw) return true

      const haystack = `${item.name ?? ""} ${item.tags ?? ""}`.toLowerCase()
      return haystack.includes(kw)
    })
  })

  /** 总页数(关闭分页时恒为 1) */
  const pageCount = computed(() => (paginationEnabled.value ? Math.max(1, Math.ceil(filteredList.value.length / pageSize.value)) : 1))

  /** 当前页数据(关闭分页时等于全部筛选结果) */
  const pagedList = computed(() => {
    if (!paginationEnabled.value) return filteredList.value
    const start = (page.value - 1) * pageSize.value
    return filteredList.value.slice(start, start + pageSize.value)
  })

  /**
   * 跳转到指定页(自动收敛到合法范围)
   * @param value 目标页码
   */
  const setPage = (value: number) => {
    page.value = Math.min(Math.max(1, Math.floor(value)), pageCount.value)
  }

  // 筛选条件或每页条数变化后回到第一页
  watch([keywordFilter, campSelect, raceSelect, statusSelect, pageSize], () => {
    page.value = 1
  })

  // 总数收缩后收敛页码
  watch(pageCount, (count) => {
    if (page.value > count) page.value = count
  })

  /** 拉取全部角色信息 */
  const fetchRoleList = async () => {
    if (isLoading.value) return
    isLoading.value = true
    try {
      const res = await api_get_role_all_info()
      if (res.code !== 200) throw new Error(res.msg)
      roleList.value = res.data?.role_list ?? []
      // 列表更新后清理已不存在的筛选项，避免出现"筛选项已失效但结果为空"的困惑
      campSelect.value = keepAvailable(campSelect.value, campOptions.value)
      raceSelect.value = keepAvailable(raceSelect.value, raceOptions.value)
      setPage(page.value)
    } catch (e) {
      errorMsg(e, "角色信息获取失败")
    } finally {
      isLoading.value = false
    }
  }

  /**
   * 新增角色
   * @param data 新增请求体
   */
  const createRole = async (data: RoleCreateRequest) => {
    if (isSubmitting.value) return false
    isSubmitting.value = true
    try {
      const res = await api_post_role_create(data)
      if (res.code !== 200) throw new Error(res.msg)
      toast.success(res.msg || "角色信息添加成功")
      await fetchRoleList()
      return true
    } catch (e) {
      errorMsg(e, "角色信息添加失败")
      return false
    } finally {
      isSubmitting.value = false
    }
  }

  /**
   * 修改角色(删除即提交 status=0)
   * @param data 修改请求体
   */
  const updateRole = async (data: RoleUpdateRequest) => {
    if (isSubmitting.value) return false
    if (Object.keys(data).length <= 1) {
      errorMsg("没有要修改的字段")
      return false
    }
    isSubmitting.value = true
    try {
      const res = await api_post_role_update(data)
      if (res.code !== 200) throw new Error(res.msg)
      toast.success(res.msg || "角色信息修改成功")
      await fetchRoleList()
      return true
    } catch (e) {
      errorMsg(e, "角色信息修改失败")
      return false
    } finally {
      isSubmitting.value = false
    }
  }

  /**
   * 删除角色(后端无删除路由，通过 status=0 表示删除)
   * @param id 角色 id
   * @returns 是否删除成功
   */
  const deleteRole = (id: number) => updateRole({ id, status: RoleStatusEnum.deleted })

  /** 清空全部筛选条件 */
  const resetFilters = () => {
    keyword.value = ""
    campSelect.value = []
    raceSelect.value = []
    statusSelect.value = []
  }

  return {
    roleList,
    isLoading,
    isSubmitting,
    keyword,
    campSelect,
    raceSelect,
    statusSelect,
    campOptions,
    raceOptions,
    statusOptions,
    filteredList,
    hasActiveFilter,
    paginationEnabled,
    pageSize,
    page,
    pageCount,
    pagedList,
    setPage,
    fetchRoleList,
    createRole,
    updateRole,
    deleteRole,
    resetFilters,
  }
}
