import useSettings from "@app/core/hooks/useSettings"

/** 需要通过 GitHub 代理访问的域名（含 Release 重定向后的资源域名，与服务端代理口径一致） */
const GITHUB_PROXY_HOSTS = new Set([
  "github.com",
  "www.github.com",
  "api.github.com",
  "codeload.github.com",
  "raw.githubusercontent.com",
  "gist.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com",
])

/**
 * 规范化 GitHub 代理前缀：去首尾空白并保证以 / 结尾
 * 非法地址（协议不是 http/https、包含账号密码）或空字符串返回空字符串
 * @param raw 原始代理地址
 */
export const normalizeGithubProxyPrefix = (raw: string): string => {
  const trimmed = String(raw ?? "").trim()
  if (!trimmed) return ""
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return ""
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return ""
  if (url.username || url.password) return ""
  const base = `${url.origin}${url.pathname.replace(/\/+$/, "")}`
  return `${base}/`
}

/**
 * 读取设置中的 GitHub 代理前缀（未启用或地址非法时返回空字符串）
 * 默认关闭；开启后用于改写 Live2D 远程资源与角色识别的 GitHub 请求
 */
export const getGithubProxySetting = (): string => {
  try {
    const settings = useSettings()
    if (!settings.getValue("general.githubProxyEnabled")) return ""
    const raw = settings.getValue("general.githubProxy")
    const prefix = normalizeGithubProxyPrefix(raw)
    if (raw.trim() && !prefix) {
      console.warn("GitHub 代理地址无效，已回退为直连:", raw)
    }
    return prefix
  } catch (error) {
    console.warn("读取 GitHub 代理设置失败，将使用直连:", error)
    return ""
  }
}

/**
 * 将 GitHub 地址改写为经代理访问的地址；非 GitHub 地址、未启用代理或已是代理地址时原样返回
 * @param url 原始请求地址
 * @param proxyPrefix 已规范化的代理前缀，缺省时读取当前设置
 */
export const applyGithubProxyUrl = (url: string, proxyPrefix: string = getGithubProxySetting()): string => {
  if (!proxyPrefix) return url
  if (url.startsWith(proxyPrefix)) return url
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  if (!GITHUB_PROXY_HOSTS.has(parsed.hostname.toLowerCase())) return url
  return `${proxyPrefix}${url}`
}
