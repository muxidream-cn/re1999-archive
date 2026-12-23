import { buildGithubListingCacheKey } from "./githubListingCache"

import type { Live2DSourceRef, RemoteLive2DModelInfo } from "@app/core/adapters/live2d"


/** Live2D 远程角色列表缓存命名空间 */
export const LIVE2D_REMOTE_MODELS_CACHE_NAMESPACE = "live2d-remote-models"

/**
 * 构造 Live2D 模型源远程角色列表的缓存键
 * @param source 下载源 / 模型源
 */
export const buildLive2DModelsCacheKey = (source: Pick<Live2DSourceRef, "owner" | "repo" | "branch" | "rolesPath">): string =>
  buildGithubListingCacheKey({
    namespace: LIVE2D_REMOTE_MODELS_CACHE_NAMESPACE,
    owner: source.owner,
    repo: source.repo,
    reference: source.branch,
    path: source.rolesPath
      .replace(/\\/g, "/")
      .replace(/^\/+|\/+$/g, "")
      .split("/")
      .filter(Boolean)
      .join("/"),
  })

/**
 * 校验单条远程模型信息
 * @param value
 */
export const isRemoteLive2DModelInfo = (value: unknown): value is RemoteLive2DModelInfo => {
  if (!value || typeof value !== "object") return false
  const model = value as Partial<RemoteLive2DModelInfo>
  return (
    typeof model.name === "string" &&
    typeof model.supported === "boolean" &&
    (model.kind === "live2d" || model.kind === "spine" || model.kind === "unknown")
  )
}

/**
 * 校验远程模型信息列表
 * @param value
 */
export const isRemoteLive2DModelInfoList = (value: unknown): value is RemoteLive2DModelInfo[] =>
  Array.isArray(value) && value.every(isRemoteLive2DModelInfo)

/**
 * 规范化并排序远程模型列表（按名称去重）
 * @param models 原始列表
 */
export const normalizeRemoteLive2DModels = (models: RemoteLive2DModelInfo[]): RemoteLive2DModelInfo[] =>
  [...new Map(models.map((model) => [model.name, model])).values()].sort((left, right) => left.name.localeCompare(right.name))
