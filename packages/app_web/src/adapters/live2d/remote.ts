import { applyGithubProxyUrl, getGithubProxySetting } from "@app/core/utils/githubProxy"
import { getGithubTokenSetting } from "@app/core/utils/githubToken"

import { remoteListingCache } from "./storage"

import type { GithubDirectoryListing, GithubRepositoryInfo, RemoteLive2DModelInfo, RemoteLive2DModelKind } from "@app/core/adapters/live2d"

/** 浏览器本地导入模型的固定根标识 */
export const WEB_LOCAL_LIVE2D_ROOT = "web-local://live2d"

const GITHUB_API_BASE = "https://api.github.com"
const GITHUB_CDN_BASE = "https://cdn.jsdelivr.net/gh"
const GITHUB_RAW_BASE = "https://raw.githubusercontent.com"

/** 浏览器可解析的远程来源配置 */
export type RemoteLive2DSource =
  | { kind: "github"; root: string; owner: string; repo: string; branch: string; path: string }
  | { kind: "static"; root: string; baseUrl: string }

/** 资源根标识分类结果 */
export type WebLive2DRoot = { kind: "local"; root: string } | RemoteLive2DSource

/**
 * 资源根标识基础规范化：去首尾空白、反斜杠转正斜杠、去掉末尾斜杠
 * @param raw 用户配置的 live2d.resourcePath
 */
export const normalizeResourceRoot = (raw: string): string => {
  const trimmed = String(raw ?? "").trim()
  if (!trimmed) throw new Error("尚未配置 Live2D 资源来源")
  if (trimmed === WEB_LOCAL_LIVE2D_ROOT) return WEB_LOCAL_LIVE2D_ROOT
  return trimmed.replace(/\\/g, "/").replace(/\/+$/, "")
}

/**
 * 规范化模型 / 文件相对路径，拒绝绝对路径、`..` 越界与空字节
 * @param raw 相对路径
 */
export const normalizeRelativePath = (raw: string): string => {
  const replaced = String(raw ?? "")
    .replace(/\\/g, "/")
    .trim()
  if (!replaced) throw new Error("Live2D 文件路径不能为空")
  if (replaced.startsWith("/") || /^[A-Za-z]:/.test(replaced)) {
    throw new Error(`非法的 Live2D 文件路径：${raw}`)
  }
  const segments: string[] = []
  for (const segment of replaced.split("/")) {
    if (!segment || segment === ".") continue
    if (segment === ".." || segment.includes("\u0000")) {
      throw new Error(`非法的 Live2D 文件路径：${raw}`)
    }
    segments.push(segment)
  }
  if (!segments.length) throw new Error(`非法的 Live2D 文件路径：${raw}`)
  return segments.join("/")
}

/**
 * 逐段 URL 编码路径，保留 `/` 分隔
 * @param path
 */
const encodePathSegments = (path: string): string =>
  path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")

/**
 * 安全解码 URL 路径段
 * @param pathname
 * @param rawRoot
 */
const decodePathSegments = (pathname: string, rawRoot: string): string[] =>
  pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment)
      } catch {
        throw new Error(`无效的 Live2D 资源地址：${rawRoot}`)
      }
    })

/**
 * 解析 GitHub 仓库目录 URL：https://github.com/<owner>/<repo>/tree/<branch>/<path>
 * @param url 已解析的 URL
 * @param rawRoot 原始输入（用于报错）
 */
const parseGithubTreeUrl = (url: URL, rawRoot: string): RemoteLive2DSource => {
  if (url.search || url.hash) throw new Error("Live2D 资源地址不能包含查询参数或锚点")
  const segments = decodePathSegments(url.pathname, rawRoot)
  const [owner, repo, tree, branch, ...rest] = segments
  if (!owner || !repo || tree !== "tree" || !branch) {
    throw new Error("GitHub 地址需指向仓库目录，例如 https://github.com/<owner>/<repo>/tree/<branch>/<path>")
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error(`无效的 GitHub 仓库地址：${rawRoot}`)
  }
  const path = rest.join("/")
  if (path) normalizeRelativePath(path)
  const root = `https://github.com/${owner}/${repo}/tree/${encodeURIComponent(branch)}${path ? `/${encodePathSegments(path)}` : ""}`
  return { kind: "github", root, owner, repo, branch, path }
}

/**
 * 将资源根标识归类为本地库、GitHub 仓库目录或静态资源基址
 * @param raw live2d.resourcePath 配置值
 */
export const classifyResourceRoot = (raw: string): WebLive2DRoot => {
  const root = normalizeResourceRoot(raw)
  if (root === WEB_LOCAL_LIVE2D_ROOT) return { kind: "local", root }
  let url: URL
  try {
    url = new URL(root)
  } catch {
    throw new Error(`无效的 Live2D 资源地址：${root}`)
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Live2D 资源地址仅支持 http:// 或 https:// 开头")
  }
  if (url.username || url.password) throw new Error("Live2D 资源地址不支持包含账号密码")
  const host = url.hostname.toLowerCase()
  if (host === "github.com" || host === "www.github.com") return parseGithubTreeUrl(url, root)
  if (url.search || url.hash) throw new Error("Live2D 资源地址不能包含查询参数或锚点")
  const basePath = url.pathname.replace(/\/+$/, "")
  const baseUrl = `${url.origin}${basePath}`
  return { kind: "static", root: baseUrl, baseUrl }
}

/**
 * GitHub Contents API 地址
 * @param source
 * @param path
 */
const githubContentsUrl = (source: Extract<RemoteLive2DSource, { kind: "github" }>, path: string): string => {
  const encodedPath = path ? `/${encodePathSegments(path)}` : ""
  return `${GITHUB_API_BASE}/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/contents${encodedPath}?ref=${encodeURIComponent(source.branch)}`
}

/** 构造 GitHub API 请求头，填写 Token 时附带 Bearer 鉴权 */
const githubApiHeaders = (): Record<string, string> => {
  const token = getGithubTokenSetting()
  const headers: Record<string, string> = { Accept: "application/vnd.github+json" }
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

/**
 * 将 GitHub 返回的 HTTP 状态转为中文说明
 * @param status HTTP 状态码
 * @param action 请求动作描述
 */
const describeGithubStatus = (status: number, action: string): string => {
  if (status === 401) return `${action}失败：GitHub Token 无效或已过期，请在设置中更新（HTTP 401）`
  if (status === 403) {
    return `${action}失败：GitHub API 拒绝访问（HTTP 403），可能是请求频率受限或 Token 权限不足；可稍后重试或检查设置中的 GitHub Token`
  }
  if (status === 404) return `${action}失败：资源不存在（HTTP 404），请检查仓库、分支与目录路径`
  return `${action}失败（HTTP ${status}）`
}

/**
 * 请求 GitHub Contents API 并解析 JSON
 * @param url API 地址
 * @param action 请求动作描述
 */
const fetchGithubJson = async (url: string, action: string): Promise<unknown> => {
  let response: Response
  try {
    response = await fetch(applyGithubProxyUrl(url), { headers: githubApiHeaders() })
  } catch (error) {
    throw new Error(`${action}失败：网络请求异常（${error instanceof Error ? error.message : String(error)}）`)
  }
  if (!response.ok) throw new Error(describeGithubStatus(response.status, action))
  try {
    return (await response.json()) as unknown
  } catch {
    throw new Error(`${action}失败：返回内容不是有效的 JSON`)
  }
}

/**
 * 检查 GitHub 仓库中指定路径文件是否存在（404 视为不存在，其他错误抛出）
 * @param source 已分类的远程来源
 * @param path 仓库内相对路径
 */
const checkGithubFileExists = async (source: Extract<RemoteLive2DSource, { kind: "github" }>, path: string): Promise<boolean> => {
  const action = `检查 GitHub 模型目录 ${path}`
  let response: Response
  try {
    response = await fetch(applyGithubProxyUrl(githubContentsUrl(source, path)), { headers: githubApiHeaders() })
  } catch (error) {
    throw new Error(`${action}失败：网络请求异常（${error instanceof Error ? error.message : String(error)}）`)
  }
  if (response.status === 404) return false
  if (!response.ok) throw new Error(describeGithubStatus(response.status, action))
  return true
}

interface GithubContentEntry {
  name?: unknown
  type?: unknown
}

/**
 * 列出 GitHub 仓库目录下符合 `<dir>/<dir>.model3.json` 布局的模型目录
 * @param source
 */
const listGithubModels = async (source: Extract<RemoteLive2DSource, { kind: "github" }>): Promise<string[]> => {
  const cacheKey = `github:${source.root}`
  const cached = remoteListingCache.get(cacheKey)
  if (cached) return cached
  const entries = await fetchGithubJson(githubContentsUrl(source, source.path), "读取 GitHub 仓库目录")
  if (!Array.isArray(entries)) throw new Error("读取 GitHub 仓库目录失败：该地址不是目录")
  const dirs = (entries as GithubContentEntry[])
    .filter((entry) => entry && entry.type === "dir" && typeof entry.name === "string")
    .map((entry) => entry.name as string)
    .filter((name) => name && !name.startsWith(".") && name !== "__MACOSX")
  const models: string[] = []
  const batchSize = 4
  for (let index = 0; index < dirs.length; index += batchSize) {
    const batch = dirs.slice(index, index + batchSize)
    const results = await Promise.all(
      batch.map(async (name) => {
        const modelFile = source.path ? `${source.path}/${name}/${name}.model3.json` : `${name}/${name}.model3.json`
        return (await checkGithubFileExists(source, modelFile)) ? name : null
      })
    )
    for (const name of results) {
      if (name) models.push(name)
    }
  }
  models.sort()
  remoteListingCache.set(cacheKey, models)
  return models
}

/**
 * 读取静态资源基址根部的 manifest.json，返回模型相对目录列表
 * @param source
 */
const listStaticModels = async (source: Extract<RemoteLive2DSource, { kind: "static" }>): Promise<string[]> => {
  const cacheKey = `static:${source.root}`
  const cached = remoteListingCache.get(cacheKey)
  if (cached) return cached
  const manifestUrl = `${source.baseUrl}/manifest.json`
  let response: Response
  try {
    response = await fetch(manifestUrl)
  } catch (error) {
    throw new Error(`读取模型清单 ${manifestUrl} 失败：网络请求异常（${error instanceof Error ? error.message : String(error)}）`)
  }
  if (!response.ok) {
    throw new Error(`读取模型清单失败（HTTP ${response.status}）：${manifestUrl}，请确认静态资源目录根部包含 manifest.json`)
  }
  let data: unknown
  try {
    data = (await response.json()) as unknown
  } catch {
    throw new Error(`模型清单不是有效的 JSON：${manifestUrl}`)
  }
  if (!Array.isArray(data)) throw new Error("模型清单格式错误：manifest.json 应为模型相对目录字符串数组")
  const models: string[] = []
  for (const item of data) {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error("模型清单格式错误：manifest.json 应为模型相对目录字符串数组")
    }
    const modelPath = normalizeRelativePath(item)
    if (!models.includes(modelPath)) models.push(modelPath)
  }
  remoteListingCache.set(cacheKey, models)
  return models
}

/**
 * 列出远程来源下的模型目录
 * @param source 已分类的远程来源
 */
export const listRemoteModels = async (source: RemoteLive2DSource): Promise<string[]> =>
  source.kind === "github" ? listGithubModels(source) : listStaticModels(source)

const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9-]+$/
const GITHUB_REPO_PATTERN = /^[A-Za-z0-9_.-]+$/
const GITHUB_BRANCH_PATTERN = /^[A-Za-z0-9._/-]+$/

/**
 * 校验 GitHub 仓库所有者名称
 * @param owner 所有者名称
 */
const validateGithubOwner = (owner: string): string => {
  const trimmed = owner.trim()
  if (!trimmed || trimmed.length > 100 || trimmed.startsWith(".") || !GITHUB_OWNER_PATTERN.test(trimmed)) {
    throw new Error(`GitHub 仓库所有者名称无效：${owner}`)
  }
  return trimmed
}

/**
 * 校验 GitHub 仓库名
 * @param repo 仓库名
 */
const validateGithubRepo = (repo: string): string => {
  const trimmed = repo.trim()
  if (!trimmed || trimmed.length > 128 || trimmed.startsWith(".") || trimmed === "." || trimmed === ".." || !GITHUB_REPO_PATTERN.test(trimmed)) {
    throw new Error(`GitHub 仓库名无效：${repo}`)
  }
  return trimmed
}

/**
 * 校验 GitHub 分支名
 * @param branch 分支名
 */
const validateGithubBranch = (branch: string): string => {
  const trimmed = branch.trim()
  if (
    !trimmed ||
    trimmed.length > 200 ||
    trimmed.startsWith("/") ||
    trimmed.endsWith("/") ||
    trimmed.includes("..") ||
    trimmed.includes("//") ||
    !GITHUB_BRANCH_PATTERN.test(trimmed)
  ) {
    throw new Error(`GitHub 分支名称无效：${branch}`)
  }
  return trimmed
}

/**
 * 解析仓库输入：支持 owner/repo 或 github.com 仓库地址
 * @param raw 用户输入
 */
const parseGithubRepositoryInput = (raw: string): { owner: string; repo: string } => {
  const trimmed = String(raw ?? "").trim()
  if (!trimmed) throw new Error("请输入 GitHub 仓库地址，例如 https://github.com/owner/repo")
  const withoutQuery = trimmed.split(/[?#]/)[0].trim()
  let path: string
  const prefixMatch = withoutQuery.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i)
  if (prefixMatch) {
    path = prefixMatch[1]
  } else if (withoutQuery.includes("://") || withoutQuery.startsWith("git@")) {
    throw new Error("仅支持 github.com 仓库地址或 owner/repo 格式")
  } else {
    path = withoutQuery
  }
  const cleaned = path.trim().replace(/^\/+|\/+$/g, "")
  const withoutGit = cleaned.endsWith(".git") ? cleaned.slice(0, -4) : cleaned
  const trimmedPath = withoutGit.replace(/^\/+|\/+$/g, "")
  const parts = trimmedPath.split("/")
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error("GitHub 仓库地址格式无效，应为 https://github.com/owner/repo")
  }
  return { owner: validateGithubOwner(parts[0]), repo: validateGithubRepo(parts[1]) }
}

/**
 * 解析 GitHub 仓库地址，读取规范仓库名与默认分支
 * @param input 仓库地址或 owner/repo
 */
export const resolveGithubRepository = async (input: string): Promise<GithubRepositoryInfo> => {
  const { owner, repo } = parseGithubRepositoryInput(input)
  const action = "解析 GitHub 仓库"
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const payload = await fetchGithubJson(url, action)
  if (!payload || typeof payload !== "object") throw new Error(`${action}失败：返回内容格式错误`)
  const record = payload as Record<string, unknown>
  const fullName = typeof record.full_name === "string" ? record.full_name : ""
  const canonicalOwner = fullName.split("/")[0] || owner
  const repoName = typeof record.name === "string" && GITHUB_REPO_PATTERN.test(record.name) ? record.name : repo
  const defaultBranch =
    typeof record.default_branch === "string" && GITHUB_BRANCH_PATTERN.test(record.default_branch) ? record.default_branch : "main"
  const htmlUrl =
    typeof record.html_url === "string" && record.html_url.startsWith("https://github.com/")
      ? record.html_url
      : `https://github.com/${canonicalOwner}/${repoName}`
  return {
    owner: validateGithubOwner(canonicalOwner),
    repo: validateGithubRepo(repoName),
    repoName: validateGithubRepo(repoName),
    defaultBranch,
    htmlUrl,
  }
}

/**
 * 读取 GitHub 仓库分支列表（分页读取，最多 10 页）
 * @param owner 仓库所有者
 * @param repo 仓库名
 */
export const listGithubBranches = async (owner: string, repo: string): Promise<string[]> => {
  const safeOwner = validateGithubOwner(owner)
  const safeRepo = validateGithubRepo(repo)
  const names: string[] = []
  for (let page = 1; page <= 10; page += 1) {
    const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(safeOwner)}/${encodeURIComponent(safeRepo)}/branches?per_page=100&page=${page}`
    const entries = await fetchGithubJson(url, "获取 GitHub 分支列表")
    if (!Array.isArray(entries)) throw new Error("获取 GitHub 分支列表失败：返回内容格式错误")
    let count = 0
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue
      count += 1
      const name = (entry as { name?: unknown }).name
      if (typeof name !== "string") continue
      try {
        names.push(validateGithubBranch(name))
      } catch {
        // 忽略不符合命名规则的分支
      }
    }
    if (count < 100) break
  }
  return [...new Set(names)].sort((left, right) => left.toLowerCase().localeCompare(right.toLowerCase()))
}

/**
 * 列出 GitHub 仓库指定目录下的子目录（用于选择角色父级文件夹）
 * @param owner 仓库所有者
 * @param repo 仓库名
 * @param reference 分支或提交
 * @param rawPath 仓库内相对目录，空字符串表示根目录
 */
export const listGithubDirectories = async (owner: string, repo: string, reference: string, rawPath: string): Promise<GithubDirectoryListing> => {
  const safeOwner = validateGithubOwner(owner)
  const safeRepo = validateGithubRepo(repo)
  const safeReference = validateGithubBranch(reference)
  const rawTrimmed = String(rawPath ?? "")
    .replace(/\\/g, "/")
    .trim()
    .replace(/^\/+|\/+$/g, "")
  const normalizedPath = rawTrimmed ? normalizeRelativePath(rawTrimmed) : ""
  const encodedPath = normalizedPath ? `/${encodePathSegments(normalizedPath)}` : ""
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(safeOwner)}/${encodeURIComponent(safeRepo)}/contents${encodedPath}?ref=${encodeURIComponent(safeReference)}`
  const entries = await fetchGithubJson(url, `读取 GitHub 仓库目录 ${normalizedPath || "/"}`)
  if (!Array.isArray(entries)) throw new Error("读取 GitHub 仓库目录失败：该地址不是目录")
  const prefix = normalizedPath ? `${normalizedPath}/` : ""
  const directories: Array<{ name: string; path: string }> = []
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue
    const record = entry as { name?: unknown; path?: unknown; type?: unknown }
    if (record.type !== "dir" || typeof record.name !== "string" || typeof record.path !== "string") continue
    if (record.name === ".git") continue
    const relative = prefix ? (record.path.startsWith(prefix) ? record.path.slice(prefix.length) : "") : record.path
    if (!relative || relative.includes("/")) continue
    directories.push({ name: record.name, path: record.path })
  }
  directories.sort((left, right) => left.name.toLowerCase().localeCompare(right.name.toLowerCase()))
  return { path: normalizedPath, entries: directories }
}

interface GithubTreeEntry {
  path: string
  type: string
}

interface GithubTreeSnapshot {
  entries: GithubTreeEntry[]
  truncated: boolean
}

interface GithubTreePayload {
  tree?: unknown
  truncated?: unknown
}

/**
 * 规范化可选仓库相对目录路径
 * @param raw 原始路径
 */
const normalizeOptionalRepoPath = (raw: string): string => {
  const trimmed = String(raw ?? "")
    .replace(/\\/g, "/")
    .trim()
    .replace(/^\/+|\/+$/g, "")
  return trimmed ? normalizeRelativePath(trimmed) : ""
}

/**
 * 校验 GitHub 仓库中的角色目录名（禁止路径分隔符与隐藏目录）
 * @param name 目录名
 */
const isValidModelName = (name: string): boolean => {
  if (!name || name === "." || name === ".." || name.startsWith(".")) return false
  if (name.includes("/") || name.includes("\\") || name.includes("\u0000")) return false
  return true
}

/**
 * 解析 GitHub 分支对应的最新提交 SHA
 * @param source 已分类的 GitHub 来源
 */
const resolveGithubCommitSha = async (source: Extract<RemoteLive2DSource, { kind: "github" }>): Promise<string> => {
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/commits?sha=${encodeURIComponent(source.branch)}&per_page=1`
  const payload = await fetchGithubJson(url, "读取 GitHub 分支提交信息")
  if (!Array.isArray(payload) || !payload.length) throw new Error(`未找到 GitHub 分支对应的提交：${source.branch}`)
  const first = payload[0] as { sha?: unknown }
  if (typeof first?.sha !== "string" || !first.sha.trim()) throw new Error(`未找到 GitHub 分支对应的提交：${source.branch}`)
  return first.sha
}

/**
 * 递归读取 GitHub 仓库文件树
 * @param source 已分类的 GitHub 来源
 */
const fetchGithubTree = async (source: Extract<RemoteLive2DSource, { kind: "github" }>): Promise<GithubTreeSnapshot> => {
  const commitSha = await resolveGithubCommitSha(source)
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`
  const payload = (await fetchGithubJson(url, "读取 GitHub 仓库文件树")) as GithubTreePayload | null
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.tree)) {
    throw new Error("读取 GitHub 仓库文件树失败：返回内容格式错误")
  }
  const entries: GithubTreeEntry[] = []
  for (const item of payload.tree) {
    if (!item || typeof item !== "object") continue
    const record = item as { path?: unknown; type?: unknown }
    if (typeof record.path !== "string" || typeof record.type !== "string") continue
    entries.push({ path: record.path, type: record.type })
  }
  return { entries, truncated: payload.truncated === true }
}

/**
 * 根据角色目录内文件判断资源类型（与桌面端 Rust 分类规则一致）
 * @param modelName 角色目录名
 * @param files 相对角色目录的文件路径列表
 */
const classifyRemoteModelFiles = (modelName: string, files: readonly string[]): RemoteLive2DModelKind => {
  const modelFile = `${modelName}.model3.json`.toLowerCase()
  if (files.some((file) => file.toLowerCase() === modelFile)) return "live2d"
  if (files.some((file) => /\.(?:skel|atlas)$/i.test(file))) return "spine"
  return "unknown"
}

/**
 * 将角色父级目录下的文件按角色目录归类
 * @param entries 仓库文件树条目
 * @param rolesPath 角色父级目录
 */
const groupTreeRoleFiles = (entries: readonly GithubTreeEntry[], rolesPath: string): Map<string, string[]> => {
  const prefix = rolesPath ? `${rolesPath}/` : ""
  const grouped = new Map<string, string[]>()
  for (const entry of entries) {
    if (entry.type !== "blob" || (prefix && !entry.path.startsWith(prefix))) continue
    const relative = prefix ? entry.path.slice(prefix.length) : entry.path
    const slash = relative.indexOf("/")
    if (slash <= 0) continue
    const name = relative.slice(0, slash)
    if (!isValidModelName(name)) continue
    const files = grouped.get(name) ?? []
    files.push(relative.slice(slash + 1))
    grouped.set(name, files)
  }
  return grouped
}

/**
 * 读取指定目录下的直属子目录名
 * @param source 已分类的 GitHub 来源
 * @param path 仓库内相对目录
 */
const listGithubChildDirs = async (source: Extract<RemoteLive2DSource, { kind: "github" }>, path: string): Promise<string[]> => {
  const entries = await fetchGithubJson(githubContentsUrl(source, path), `读取 GitHub 仓库目录 ${path || "/"}`)
  if (!Array.isArray(entries)) throw new Error("读取 GitHub 仓库目录失败：该地址不是目录")
  const names: string[] = []
  for (const item of entries) {
    if (!item || typeof item !== "object") continue
    const record = item as { name?: unknown; type?: unknown }
    if (record.type !== "dir" || typeof record.name !== "string") continue
    if (!isValidModelName(record.name)) continue
    names.push(record.name)
  }
  return names
}

/**
 * 通过 Contents API 读取角色目录内全部文件（相对角色目录）
 * @param source 已分类的 GitHub 来源
 * @param dirPath 仓库内目录
 * @param prefix 相对前缀
 */
const collectGithubContentsFiles = async (
  source: Extract<RemoteLive2DSource, { kind: "github" }>,
  dirPath: string,
  prefix = ""
): Promise<string[]> => {
  const entries = await fetchGithubJson(githubContentsUrl(source, dirPath), `读取 GitHub 角色目录 ${dirPath}`)
  if (!Array.isArray(entries)) throw new Error(`读取 GitHub 角色目录失败：${dirPath} 不是目录`)
  const files: string[] = []
  for (const item of entries) {
    if (!item || typeof item !== "object") continue
    const record = item as { name?: unknown; path?: unknown; type?: unknown }
    if (typeof record.name !== "string" || typeof record.path !== "string") continue
    if (record.name.startsWith(".")) continue
    const relative = prefix ? `${prefix}/${record.name}` : record.name
    if (record.type === "dir") {
      files.push(...(await collectGithubContentsFiles(source, record.path, relative)))
    } else if (record.type === "file") {
      files.push(relative)
    }
  }
  return files
}

/**
 * 预检查 GitHub 模型源角色父级目录下的角色目录类型
 * - 优先使用 Git Tree API 一次性读取文件结构；树被截断时补充 Contents API 查询
 * - 每次调用都会重新请求，缓存由上层 `useGithubListingCache` 按天控制
 * @param source 已分类的 GitHub 来源
 */
export const inspectGithubRemoteModels = async (source: Extract<RemoteLive2DSource, { kind: "github" }>): Promise<RemoteLive2DModelInfo[]> => {
  const rolesPath = normalizeOptionalRepoPath(source.path)
  const tree = await fetchGithubTree(source)
  const grouped = groupTreeRoleFiles(tree.entries, rolesPath)
  if (tree.truncated) {
    const roleNames = await listGithubChildDirs(source, rolesPath)
    for (const name of roleNames) {
      if (grouped.has(name)) continue
      const rolePath = rolesPath ? `${rolesPath}/${name}` : name
      try {
        grouped.set(name, await collectGithubContentsFiles(source, rolePath))
      } catch (error) {
        console.warn(`补充读取 GitHub 角色目录失败：${rolePath}`, error)
        grouped.set(name, [])
      }
    }
  }
  return [...grouped.entries()]
    .map(([name, files]) => {
      const kind = classifyRemoteModelFiles(name, files)
      return { name, kind, supported: kind === "live2d" } satisfies RemoteLive2DModelInfo
    })
    .sort((left, right) => left.name.localeCompare(right.name))
}

/**
 * 列出 GitHub 远程角色目录内全部相对文件路径（用于点击下载时拉取完整模型）
 * @param source 已分类的 GitHub 来源
 * @param modelName 角色目录名
 */
export const listGithubRemoteModelFiles = async (source: Extract<RemoteLive2DSource, { kind: "github" }>, modelName: string): Promise<string[]> => {
  if (!isValidModelName(modelName)) throw new Error(`无效的远程角色目录名：${modelName}`)
  const rolesPath = normalizeOptionalRepoPath(source.path)
  const rolePath = rolesPath ? `${rolesPath}/${modelName}` : modelName
  const tree = await fetchGithubTree(source)
  const prefix = `${rolePath}/`
  const fromTree = tree.entries
    .filter((entry) => entry.type === "blob" && entry.path.startsWith(prefix))
    .map((entry) => entry.path.slice(prefix.length))
    .filter((path) => isValidRelativeModelFile(path))
  if (!tree.truncated) return [...new Set(fromTree)].sort()
  const fallback = (await collectGithubContentsFiles(source, rolePath)).filter((path) => isValidRelativeModelFile(path))
  return [...new Set([...fromTree, ...fallback])].sort()
}

/**
 * 校验模型目录内相对文件路径，过滤隐藏文件
 * @param raw 相对路径
 */
function isValidRelativeModelFile(raw: string): boolean {
  try {
    const normalized = normalizeRelativePath(raw)
    return normalized.split("/").every((segment) => segment && !segment.startsWith("."))
  } catch {
    return false
  }
}

/**
 * 下载远程文件字节并给出中文错误
 * @param url
 * @param relativePath
 */
const fetchRemoteBytes = async (url: string, relativePath: string): Promise<Uint8Array> => {
  let response: Response
  try {
    response = await fetch(url)
  } catch (error) {
    throw new Error(`读取远程文件 ${relativePath} 失败：网络请求异常（${error instanceof Error ? error.message : String(error)}）`)
  }
  if (!response.ok) throw new Error(`读取远程文件 ${relativePath} 失败（HTTP ${response.status}）`)
  try {
    return new Uint8Array(await response.arrayBuffer())
  } catch (error) {
    throw new Error(`读取远程文件 ${relativePath} 失败：响应内容读取异常（${error instanceof Error ? error.message : String(error)}）`)
  }
}

/**
 * 读取远程来源中的模型文件：默认 jsDelivr 优先、失败回退 raw.githubusercontent.com；
 * 开启 GitHub 代理时优先走代理后的 raw.githubusercontent.com，失败再回退 jsDelivr
 * @param source 已分类的远程来源
 * @param relativePath 已规范化的相对路径
 */
export const readRemoteFile = async (source: RemoteLive2DSource, relativePath: string): Promise<Uint8Array> => {
  if (source.kind === "static") {
    const url = `${source.baseUrl}/${encodePathSegments(relativePath)}`
    return fetchRemoteBytes(url, relativePath)
  }
  const repoFilePath = source.path ? `${source.path}/${relativePath}` : relativePath
  const encodedPath = encodePathSegments(repoFilePath)
  const jsdelivrUrl = `${GITHUB_CDN_BASE}/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}@${encodeURIComponent(source.branch)}/${encodedPath}`
  const rawUrl = `${GITHUB_RAW_BASE}/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/${encodeURIComponent(source.branch)}/${encodedPath}`
  const proxyPrefix = getGithubProxySetting()
  // 开启 GitHub 代理时优先走代理 Raw 地址，避免 jsDelivr 在部分网络下不可用；未开启时保持 jsDelivr 优先
  if (proxyPrefix) {
    const proxiedRawUrl = applyGithubProxyUrl(rawUrl, proxyPrefix)
    try {
      return await fetchRemoteBytes(proxiedRawUrl, relativePath)
    } catch (rawError) {
      try {
        return await fetchRemoteBytes(jsdelivrUrl, relativePath)
      } catch (cdnError) {
        const rawMessage = rawError instanceof Error ? rawError.message : String(rawError)
        const cdnMessage = cdnError instanceof Error ? cdnError.message : String(cdnError)
        throw new Error(`${rawMessage}（jsDelivr：${cdnMessage}）`)
      }
    }
  }
  try {
    return await fetchRemoteBytes(jsdelivrUrl, relativePath)
  } catch (cdnError) {
    try {
      return await fetchRemoteBytes(rawUrl, relativePath)
    } catch (rawError) {
      const cdnMessage = cdnError instanceof Error ? cdnError.message : String(cdnError)
      const rawMessage = rawError instanceof Error ? rawError.message : String(rawError)
      throw new Error(`${rawMessage}（jsDelivr：${cdnMessage}）`)
    }
  }
}
