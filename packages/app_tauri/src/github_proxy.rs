//! GitHub 代理地址改写：把 github.com / api.github.com / raw.githubusercontent.com 等请求
//! 改写为「代理前缀 + 原始地址」，供前端设置中的 GitHub 代理开关使用。

use reqwest::Url;

/// 需要通过 GitHub 代理访问的域名（含 Release 重定向后的资源域名，与服务端代理口径一致）
const GITHUB_PROXY_HOSTS: &[&str] = &[
    "github.com",
    "www.github.com",
    "api.github.com",
    "codeload.github.com",
    "raw.githubusercontent.com",
    "gist.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "objects.githubusercontent.com",
];

/// 规范化前端传入的代理前缀：去首尾空白并保证以 `/` 结尾
/// 非法地址（协议不是 http/https、包含账号密码）或空字符串返回 None
pub(crate) fn normalize_proxy(provided: Option<String>) -> Option<String> {
    let trimmed = provided?.trim().trim_end_matches('/').to_string();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = Url::parse(&trimmed).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    Some(format!("{trimmed}/"))
}

/// 判断域名是否需要经 GitHub 代理访问
fn is_github_proxy_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    GITHUB_PROXY_HOSTS.iter().any(|item| *item == lower)
}

/// 将 GitHub 地址改写为经代理访问的地址；非 GitHub 地址、未启用代理或已是代理地址时原样返回
pub(crate) fn apply(url: &str, proxy: Option<&str>) -> String {
    let Some(proxy) = proxy else {
        return url.to_string();
    };
    if url.starts_with(proxy) {
        return url.to_string();
    }
    let Ok(parsed) = Url::parse(url) else {
        return url.to_string();
    };
    let Some(host) = parsed.host_str() else {
        return url.to_string();
    };
    if !is_github_proxy_host(host) {
        return url.to_string();
    }
    format!("{proxy}{url}")
}

/// [`apply`] 的 Url 版本，改写失败时回退原地址
pub(crate) fn apply_url(url: Url, proxy: Option<&str>) -> Url {
    match Url::parse(&apply(url.as_str(), proxy)) {
        Ok(next) => next,
        Err(_) => url,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_proxy_prefix() {
        assert_eq!(
            normalize_proxy(Some(" https://gh-proxy.com ".to_string())).as_deref(),
            Some("https://gh-proxy.com/")
        );
        assert_eq!(
            normalize_proxy(Some("https://mirror.example.com/gh/".to_string())).as_deref(),
            Some("https://mirror.example.com/gh/")
        );
        assert_eq!(normalize_proxy(Some("".to_string())), None);
        assert_eq!(normalize_proxy(Some("ftp://gh-proxy.com".to_string())), None);
        assert_eq!(normalize_proxy(Some("https://user:pass@gh-proxy.com".to_string())), None);
        assert_eq!(normalize_proxy(None), None);
    }

    #[test]
    fn rewrites_github_hosts_only() {
        let proxy = Some("https://gh-proxy.com/");
        assert_eq!(
            apply("https://api.github.com/repos/a/b", proxy),
            "https://gh-proxy.com/https://api.github.com/repos/a/b"
        );
        assert_eq!(
            apply("https://raw.githubusercontent.com/a/b/main/x.png", proxy),
            "https://gh-proxy.com/https://raw.githubusercontent.com/a/b/main/x.png"
        );
        assert_eq!(
            apply("https://huggingface.co/mirror/x.onnx", proxy),
            "https://huggingface.co/mirror/x.onnx"
        );
        assert_eq!(
            apply("https://gh-proxy.com/https://api.github.com/repos/a/b", proxy),
            "https://gh-proxy.com/https://api.github.com/repos/a/b"
        );
    }

    #[test]
    fn keeps_url_when_proxy_disabled() {
        assert_eq!(
            apply("https://api.github.com/repos/a/b", None),
            "https://api.github.com/repos/a/b"
        );
    }
}
