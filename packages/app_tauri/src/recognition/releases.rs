//! GitHub Releases 版本列表：一次请求获取全部版本，本地缓存（TTL 内不重复请求），
//! 合并本地已安装状态；不主动请求任何版本的 manifest.json。

use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::Client;

use crate::github_proxy::{apply as apply_github_proxy, normalize_proxy};
use crate::recognition::config::{
    RECOGNITION_RELEASES_API_URL, RELEASES_CACHE_TTL_SECS,
};
use crate::recognition::storage::{current_manifest, list_local_versions, releases_cache_path};
use crate::recognition::types::{
    GithubRelease, RecognitionVersionInfo, RecognitionVersionList, ReleasesCache,
};

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn build_client() -> Result<Client, String> {
    Client::builder()
        .user_agent("re1999-archive-recognition/1.0")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| format!("创建下载客户端失败：{e}"))
}

/// 去掉 Release tag 的 `v` 前缀得到版本号
fn version_from_tag(tag: &str) -> String {
    let trimmed = tag.trim();
    trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed)
        .to_string()
}

fn read_cache(root: &Path) -> Option<ReleasesCache> {
    let raw = fs::read_to_string(releases_cache_path(root)).ok()?;
    serde_json::from_str(&raw).ok()
}

fn write_cache(root: &Path, cache: &ReleasesCache) {
    let path = releases_cache_path(root);
    if let Some(parent) = path.parent() {
        if let Err(e) = fs::create_dir_all(parent) {
            log::warn!("[recognition] 创建版本缓存目录失败：{e}");
            return;
        }
    }
    match serde_json::to_string_pretty(cache) {
        Ok(json) => {
            if let Err(e) = fs::write(&path, json) {
                log::warn!("[recognition] 写入版本缓存失败：{e}");
            }
        }
        Err(e) => log::warn!("[recognition] 序列化版本缓存失败：{e}"),
    }
}

/// 解析 GitHub 请求使用的 Token：优先使用前端设置中传入的值，留空时回退到 GITHUB_TOKEN 环境变量
fn resolve_github_token(provided: Option<String>) -> Option<String> {
    provided
        .map(|token| token.trim().to_string())
        .filter(|token| !token.is_empty())
        .or_else(|| {
            std::env::var("GITHUB_TOKEN")
                .ok()
                .map(|token| token.trim().to_string())
                .filter(|token| !token.is_empty())
        })
}

/// 直接向 GitHub API 请求 Releases 列表（仅一次请求）
async fn fetch_releases(token: Option<&str>, proxy: Option<&str>) -> Result<Vec<GithubRelease>, String> {
    let client = build_client()?;
    let request_url = apply_github_proxy(RECOGNITION_RELEASES_API_URL, proxy);
    let mut request = client
        .get(&request_url)
        .header("Accept", "application/vnd.github+json");
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    let response = request
        .send()
        .await
        .map_err(|e| format!("获取模型版本列表失败：{e}"))?;
    let status = response.status();
    if !status.is_success() {
        let code = status.as_u16();
        if code == 401 {
            return Err("获取模型版本列表失败：GitHub Token 无效或已过期，请在设置中更新".to_string());
        }
        if code == 403 || code == 429 {
            return Err(format!(
                "获取模型版本列表失败：GitHub 接口请求受限（HTTP {code}），可稍后重试或在设置中填写 GitHub Token"
            ));
        }
        return Err(format!("获取模型版本列表失败：HTTP {code}"));
    }
    let raw = response
        .text()
        .await
        .map_err(|e| format!("读取模型版本列表失败：{e}"))?;
    serde_json::from_str::<Vec<GithubRelease>>(&raw)
        .map_err(|e| format!("解析模型版本列表失败：{e}"))
}

/// 合并 Release 列表与本地安装状态
fn build_version_list(
    root: &Path,
    cache: &ReleasesCache,
    from_cache: bool,
    warning: Option<String>,
) -> RecognitionVersionList {
    let local = list_local_versions(root);
    let active_version = current_manifest(root).map(|manifest| manifest.version);

    let mut releases: Vec<&GithubRelease> = cache.releases.iter().filter(|release| !release.draft).collect();
    // 按发布时间倒序（无发布时间排最后）
    releases.sort_by(|left, right| {
        right
            .published_at
            .as_deref()
            .unwrap_or("")
            .cmp(left.published_at.as_deref().unwrap_or(""))
    });
    let latest_version = releases
        .iter()
        .find(|release| !release.prerelease)
        .or_else(|| releases.first())
        .map(|release| version_from_tag(&release.tag_name));

    let mut versions: Vec<RecognitionVersionInfo> = Vec::new();
    for release in releases {
        let version = version_from_tag(&release.tag_name);
        if versions.iter().any(|item| item.version == version) {
            continue;
        }
        let local_entry = local.iter().find(|item| item.version == version);
        let installed = local_entry.is_some();
        let active = active_version.as_deref() == Some(version.as_str());
        let size_bytes = {
            let total: u64 = release.assets.iter().filter_map(|asset| asset.size).sum();
            if release.assets.is_empty() {
                None
            } else {
                Some(total)
            }
        };
        versions.push(RecognitionVersionInfo {
            tag: release.tag_name.clone(),
            name: release.name.clone().unwrap_or_else(|| format!("v{version}")),
            published_at: release.published_at.clone(),
            html_url: release.html_url.clone(),
            prerelease: release.prerelease,
            latest: latest_version.as_deref() == Some(version.as_str()),
            installed,
            active,
            model_shared: local_entry.is_some_and(|item| item.model_shared),
            head_model_bytes: local_entry.map(|item| item.head_model_bytes).unwrap_or(0),
            ccip_model_bytes: local_entry.map(|item| item.ccip_model_bytes).unwrap_or(0),
            model_bytes: local_entry.map(|item| item.model_bytes).unwrap_or(0),
            vector_bytes: local_entry.map(|item| item.vector_bytes).unwrap_or(0),
            version,
            size_bytes,
        });
    }

    // 追加仅存在于本地的版本（手动复制到资源目录的版本或已下架的版本）
    for item in &local {
        if versions.iter().any(|version| version.version == item.version) {
            continue;
        }
        versions.push(RecognitionVersionInfo {
            version: item.version.clone(),
            tag: format!("v{}", item.version),
            name: format!("v{}", item.version),
            published_at: None,
            html_url: None,
            prerelease: false,
            latest: false,
            installed: true,
            active: item.active,
            model_shared: item.model_shared,
            head_model_bytes: item.head_model_bytes,
            ccip_model_bytes: item.ccip_model_bytes,
            model_bytes: item.model_bytes,
            vector_bytes: item.vector_bytes,
            size_bytes: Some(item.size_bytes),
        });
    }

    RecognitionVersionList {
        versions,
        latest_version,
        active_version,
        fetched_at: Some(cache.fetched_at),
        from_cache,
        warning,
    }
}

/// 读取版本列表：TTL 内或 refresh=false 时使用本地缓存；刷新失败时回退上次缓存并给出提示
pub async fn list_versions(
    root: &Path,
    refresh: bool,
    token: Option<String>,
    proxy: Option<String>,
) -> Result<RecognitionVersionList, String> {
    let cached = read_cache(root);
    let now = unix_now();
    let fresh = cached
        .as_ref()
        .is_some_and(|cache| now.saturating_sub(cache.fetched_at) <= RELEASES_CACHE_TTL_SECS);
    if !refresh && fresh {
        log::info!("[recognition] 版本列表命中缓存");
        let cache = cached.expect("fresh cache exists");
        return Ok(build_version_list(root, &cache, true, None));
    }

    let token = resolve_github_token(token);
    let proxy = normalize_proxy(proxy);
    match fetch_releases(token.as_deref(), proxy.as_deref()).await {
        Ok(releases) => {
            let cache = ReleasesCache {
                fetched_at: now,
                releases,
            };
            write_cache(root, &cache);
            log::info!("[recognition] 已刷新模型版本列表");
            Ok(build_version_list(root, &cache, false, None))
        }
        Err(error) => match cached {
            Some(cache) => {
                log::warn!("[recognition] 刷新版本列表失败，使用缓存：{error}");
                Ok(build_version_list(
                    root,
                    &cache,
                    true,
                    Some(format!("刷新版本列表失败，已显示上次缓存：{error}")),
                ))
            }
            None => Err(error),
        },
    }
}
