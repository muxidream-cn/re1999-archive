/**
 * GitHub 仓库列表类数据（角色目录、Release 列表等）的本地持久化缓存
 * - 默认缓存 1 个月，读取不触发任何网络请求；只有用户显式刷新时才重新请求并覆盖
 * - 后续新增其他 GitHub 仓库列表时，按 `namespace + owner + repo + reference + path` 组键即可复用
 */

/** 默认缓存有效期：1 个月（30 天） */
export const GITHUB_LISTING_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000

const STORAGE_PREFIX = "re1999:github-listing-cache:v1:"

/** 缓存条目结构 */
export interface GithubListingCacheEntry<T> {
  fetchedAt: number
  data: T
}

/** 读取缓存的结果（带是否过期标记） */
export interface GithubListingCacheReadResult<T> {
  data: T
  fetchedAt: number
  /** 超过 TTL 视为过期；读取本身不会触发网络请求 */
  stale: boolean
}

/** 缓存键组成：不同仓库 / 分支 / 目录互不串键 */
export interface GithubListingCacheKeyParts {
  /** 数据用途命名空间，例如 live2d-remote-models */
  namespace: string
  owner: string
  repo: string
  /** 分支 / 标签 / 提交等引用，可省略 */
  reference?: string
  /** 仓库内路径或其他定位信息，可省略 */
  path?: string
  /** 其他区分维度（如接口版本 / 筛选条件），可省略 */
  extra?: string
}

/**
 * 构造稳定的缓存键（逐段编码避免分隔符冲突）
 * @param parts 缓存键组成
 */
export const buildGithubListingCacheKey = (parts: GithubListingCacheKeyParts): string =>
  [parts.namespace, parts.owner, parts.repo, parts.reference ?? "", parts.path ?? "", parts.extra ?? ""]
    .map((segment) => encodeURIComponent(String(segment ?? "")))
    .join(":")

/** 安全获取 localStorage（隐私模式或测试环境下可能不可用） */
const getStorage = (): Storage | null => {
  try {
    if (typeof localStorage === "undefined") return null
    return localStorage
  } catch {
    return null
  }
}

/**
 * 读取缓存（不联网）
 * @param key `buildGithubListingCacheKey` 生成的键
 * @param ttlMs 缓存有效期
 * @returns 无缓存或数据损坏时返回 null
 */
export const readGithubListingCache = <T>(key: string, ttlMs = GITHUB_LISTING_CACHE_TTL_MS): GithubListingCacheReadResult<T> | null => {
  const storage = getStorage()
  if (!storage || !key) return null
  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}${key}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<GithubListingCacheEntry<T>> | null
    if (!parsed || typeof parsed !== "object" || typeof parsed.fetchedAt !== "number" || !Number.isFinite(parsed.fetchedAt) || !("data" in parsed)) {
      return null
    }
    return {
      data: parsed.data as T,
      fetchedAt: parsed.fetchedAt,
      stale: Date.now() - parsed.fetchedAt > ttlMs,
    }
  } catch {
    return null
  }
}

/**
 * 写入缓存（覆盖旧值）
 * @param key 缓存键
 * @param data 可 JSON 序列化的列表数据
 * @param fetchedAt 获取时间戳（默认当前时间）
 * @returns 是否写入成功
 */
export const writeGithubListingCache = <T>(key: string, data: T, fetchedAt = Date.now()): boolean => {
  const storage = getStorage()
  if (!storage || !key) return false
  try {
    const entry: GithubListingCacheEntry<T> = { fetchedAt, data }
    storage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(entry))
    return true
  } catch {
    return false
  }
}

/**
 * 删除指定键的缓存
 * @param key 缓存键
 */
export const clearGithubListingCache = (key: string): void => {
  const storage = getStorage()
  if (!storage || !key) return
  try {
    storage.removeItem(`${STORAGE_PREFIX}${key}`)
  } catch {
    // 忽略存储不可用
  }
}

/**
 * 按命名空间清理全部缓存（用于清理某类数据或测试）
 * @param namespace 键组成部分的命名空间
 */
export const clearGithubListingCacheByNamespace = (namespace: string): void => {
  const storage = getStorage()
  if (!storage) return
  const prefix = `${STORAGE_PREFIX}${encodeURIComponent(namespace)}:`
  try {
    const keys: string[] = []
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key?.startsWith(prefix)) keys.push(key)
    }
    for (const key of keys) storage.removeItem(key)
  } catch {
    // 忽略存储不可用
  }
}
