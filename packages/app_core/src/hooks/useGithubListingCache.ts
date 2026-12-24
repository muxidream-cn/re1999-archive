import { onScopeDispose, ref, shallowRef, watch } from "vue"

import { GITHUB_LISTING_CACHE_TTL_MS, readGithubListingCache, writeGithubListingCache } from "@app/core/utils/githubListingCache"

interface UseGithubListingCacheOptions<T> {
  /** 缓存键；返回空字符串表示当前没有可缓存对象（例如弹窗关闭或未选择来源） */
  cacheKey: () => string
  /** 实际请求函数；仅在调用 refresh 时执行，不会自动触发 */
  fetcher: () => Promise<T>
  /** 缓存数据结构校验，避免旧版本缓存直接渲染 */
  validate?: (value: unknown) => value is T
  /** 缓存有效期（毫秒），默认 1 个月 */
  ttlMs?: number
}

/**
 * GitHub 仓库列表缓存状态封装
 * - 读取本地缓存不触发网络请求；只有显式调用 `refresh()` 才重新拉取并覆盖缓存
 * - 缓存键变化时自动重置并读取新键的缓存
 * @param options 键、请求函数与校验逻辑
 */
export default function useGithubListingCache<T>(options: UseGithubListingCacheOptions<T>) {
  const data = shallowRef<T | null>(null)
  const loading = ref(false)
  const error = ref("")
  const fetchedAt = ref<number | null>(null)
  const stale = ref(false)
  const fromCache = ref(false)
  const ttlMs = options.ttlMs ?? GITHUB_LISTING_CACHE_TTL_MS

  let loadSeq = 0

  /** 读取当前键对应的本地缓存（不联网） */
  const reloadCache = () => {
    const key = options.cacheKey()
    if (!key) {
      data.value = null
      fetchedAt.value = null
      stale.value = false
      fromCache.value = false
      error.value = ""
      return
    }
    const entry = readGithubListingCache<T>(key, ttlMs)
    if (!entry || (options.validate && !options.validate(entry.data))) {
      data.value = null
      fetchedAt.value = null
      stale.value = false
      fromCache.value = false
      return
    }
    data.value = entry.data
    fetchedAt.value = entry.fetchedAt
    stale.value = entry.stale
    fromCache.value = true
  }

  /** 强制请求并覆盖缓存；失败时保留已有数据并设置 error */
  const refresh = async (): Promise<T | null> => {
    const key = options.cacheKey()
    if (!key) return null
    const seq = ++loadSeq
    loading.value = true
    error.value = ""
    try {
      const result = await options.fetcher()
      if (seq !== loadSeq) return null
      const now = Date.now()
      writeGithubListingCache(key, result, now)
      data.value = result
      fetchedAt.value = now
      stale.value = false
      fromCache.value = false
      return result
    } catch (caught) {
      if (seq !== loadSeq) return null
      error.value = caught instanceof Error ? caught.message : String(caught)
      return null
    } finally {
      if (seq === loadSeq) loading.value = false
    }
  }

  /** 清空状态并丢弃进行中的请求结果 */
  const reset = () => {
    loadSeq += 1
    loading.value = false
    error.value = ""
    data.value = null
    fetchedAt.value = null
    stale.value = false
    fromCache.value = false
  }

  watch(
    () => options.cacheKey(),
    () => {
      reset()
      reloadCache()
    }
  )

  onScopeDispose(() => {
    loadSeq += 1
  })

  reloadCache()

  return {
    data,
    loading,
    error,
    fetchedAt,
    stale,
    fromCache,
    refresh,
    reloadCache,
    reset,
  }
}
