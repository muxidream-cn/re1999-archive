import useSettings from "@app/core/hooks/useSettings"

/**
 * 读取设置中的 GitHub Token（已去除首尾空白）
 * 供 Live2D 远程资源与角色识别的 GitHub API 请求复用；留空或读取失败时返回空字符串，
 * 由调用方回退到匿名请求或 GITHUB_TOKEN 环境变量
 */
export const getGithubTokenSetting = (): string => {
  try {
    return useSettings().getValue("general.githubToken").trim()
  } catch (error) {
    console.warn("读取 GitHub Token 设置失败，将使用匿名请求:", error)
    return ""
  }
}
