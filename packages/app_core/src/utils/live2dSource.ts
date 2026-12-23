import type { Live2DSource, Live2DSourceRef } from "@app/core/adapters/live2d"

/** 模型源变更动作：选择、添加、切换分支或删除 */
export type Live2DSourceChangeAction = "select" | "add" | "branch" | "remove"

/** 模型源管理弹窗对外通知的变更内容 */
export interface Live2DSourceChange {
  action: Live2DSourceChangeAction
  source: Live2DSource | null
  previous: Live2DSource | null
}

/**
 * 将 GitHub 模型源转换为资源根标识（GitHub 仓库目录 URL）
 * 与 Web 端 `parseGithubTreeUrl` 的解析规则对应，保证同一来源生成稳定根以复用缓存
 * @param source 模型源唯一定位信息
 */
export const buildGithubSourceRoot = (source: Pick<Live2DSourceRef, "owner" | "repo" | "branch" | "rolesPath">): string => {
  const owner = encodeURIComponent(source.owner)
  const repo = encodeURIComponent(source.repo)
  const branch = encodeURIComponent(source.branch)
  const normalizedPath = source.rolesPath
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/")
  return `https://github.com/${owner}/${repo}/tree/${branch}${normalizedPath ? `/${normalizedPath}` : ""}`
}
