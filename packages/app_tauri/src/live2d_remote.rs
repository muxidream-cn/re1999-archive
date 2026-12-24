use std::collections::{HashMap, HashSet};
use std::time::Duration;

use reqwest::header::{ACCEPT, USER_AGENT};
use reqwest::{Client, RequestBuilder, StatusCode, Url};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tokio::time::sleep;

use crate::github_proxy::{apply_url, normalize_proxy};

const GITHUB_API_BASE: &str = "https://api.github.com";
pub(crate) const GITHUB_RAW_HOST: &str = "raw.githubusercontent.com";
const USER_AGENT_VALUE: &str = "re1999-archive-live2d-downloader";
const MAX_FILES: usize = 5000;
const MAX_DEPTH: usize = 16;
const MAX_API_ATTEMPTS: usize = 3;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Live2DSource {
    pub owner: String,
    pub repo: String,
    #[serde(default)]
    pub repo_name: String,
    pub branch: String,
    pub roles_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubRepositoryInfo {
    pub owner: String,
    pub repo: String,
    pub repo_name: String,
    pub default_branch: String,
    pub html_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubDirectoryEntry {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubDirectoryListing {
    pub path: String,
    pub entries: Vec<GithubDirectoryEntry>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum RemoteLive2DModelKind {
    Live2d,
    Spine,
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteLive2DModelInfo {
    pub name: String,
    pub kind: RemoteLive2DModelKind,
    pub supported: bool,
}

#[derive(Debug, Clone)]
pub(crate) struct RemoteFile {
    pub relative_path: String,
    pub size: u64,
}

#[derive(Debug, Deserialize)]
struct GithubContentEntry {
    name: Option<String>,
    path: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
    size: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct GithubErrorPayload {
    message: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubRepositoryPayload {
    name: Option<String>,
    full_name: Option<String>,
    default_branch: Option<String>,
    html_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubCommitEntry {
    sha: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubBranchEntry {
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubTreeResponse {
    tree: Option<Vec<GithubTreeEntry>>,
    truncated: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct GithubTreeEntry {
    path: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
    sha: Option<String>,
}

pub(crate) fn build_client(timeout: Duration) -> Result<Client, String> {
    Client::builder()
        .user_agent(USER_AGENT_VALUE)
        .connect_timeout(Duration::from_secs(12))
        .timeout(timeout)
        .build()
        .map_err(|error| format!("初始化网络客户端失败：{error}"))
}

/// 解析 GitHub 请求使用的 Token：优先使用前端设置中传入的值，留空时回退到 GITHUB_TOKEN 环境变量
pub(crate) fn github_token(provided: Option<String>) -> Option<String> {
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

fn github_request(client: &Client, url: Url, token: Option<&str>) -> RequestBuilder {
    let mut request = client
        .get(url)
        .header(USER_AGENT, USER_AGENT_VALUE)
        .header(ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    request
}

fn repo_api_url(owner: &str, repo: &str, suffix: &[&str]) -> Result<Url, String> {
    let mut url = Url::parse(GITHUB_API_BASE)
        .map_err(|error| format!("构造 GitHub API 地址失败：{error}"))?;
    {
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| "构造 GitHub API 路径失败".to_string())?;
        segments.push("repos").push(owner).push(repo);
        for segment in suffix {
            segments.push(segment);
        }
    }
    Ok(url)
}

fn contents_url(owner: &str, repo: &str, reference: &str, path: &str) -> Result<Url, String> {
    let mut suffix = vec!["contents"];
    let segments = if path.is_empty() {
        Vec::new()
    } else {
        validate_relative_path(path)?
    };
    let segment_refs: Vec<&str> = segments.iter().map(String::as_str).collect();
    suffix.extend(segment_refs);
    let mut url = repo_api_url(owner, repo, &suffix)?;
    url.query_pairs_mut().append_pair("ref", reference);
    Ok(url)
}

pub(crate) fn raw_file_url(
    source: &Live2DSource,
    commit_sha: &str,
    model_name: &str,
    relative_path: &str,
) -> Result<Url, String> {
    let relative_segments = validate_relative_path(relative_path)?;
    let mut segments: Vec<String> = Vec::new();
    for part in source.roles_path.split('/') {
        segments.push(part.to_string());
    }
    segments.push(model_name.to_string());
    segments.extend(relative_segments);
    let mut url = Url::parse(&format!("https://{GITHUB_RAW_HOST}"))
        .map_err(|error| format!("构造 GitHub Raw 地址失败：{error}"))?;
    {
        let mut path_segments = url
            .path_segments_mut()
            .map_err(|_| "构造 GitHub Raw 路径失败".to_string())?;
        path_segments
            .push(&source.owner)
            .push(&source.repo)
            .push(commit_sha);
        for segment in &segments {
            path_segments.push(segment);
        }
    }
    Ok(url)
}

fn truncate_message(message: &str, max_chars: usize) -> String {
    let trimmed = message.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let mut result: String = trimmed.chars().take(max_chars).collect();
    result.push('…');
    result
}

fn github_error_message(
    status: StatusCode,
    remaining: Option<&str>,
    remote_message: Option<&str>,
) -> String {
    let lower = remote_message.unwrap_or_default().to_ascii_lowercase();
    let code = status.as_u16();
    let rate_limited = code == 429
        || (code == 403
            && (remaining == Some("0") || lower.contains("rate limit") || lower.contains("abuse")));
    if rate_limited {
        return "GitHub API 请求受限（可能触发匿名限流）。请稍后重试，或在设置中填写 GitHub Token（也可设置 GITHUB_TOKEN 环境变量后重启应用）"
            .to_string();
    }
    let prefix = match code {
        404 => "GitHub 上的仓库或目录不存在，或不可访问",
        403 => "GitHub API 拒绝访问",
        500..=599 => "GitHub 服务暂时不可用",
        _ => "GitHub API 请求失败",
    };
    match remote_message.map(|message| truncate_message(message, 160)) {
        Some(message) if !message.is_empty() => format!("{prefix}（HTTP {code}）：{message}"),
        _ => format!("{prefix}（HTTP {code}）"),
    }
}

fn retry_after_secs(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    headers
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<u64>().ok())
        .map(|seconds| seconds.min(10))
}

async fn github_get_json<T: DeserializeOwned>(
    client: &Client,
    url: Url,
    token: Option<&str>,
    proxy: Option<&str>,
) -> Result<T, String> {
    let url = apply_url(url, proxy);
    let mut attempt = 0usize;
    loop {
        attempt += 1;
        match github_request(client, url.clone(), token).send().await {
            Ok(response) => {
                let status = response.status();
                if status.is_success() {
                    let bytes = response
                        .bytes()
                        .await
                        .map_err(|error| format!("读取 GitHub API 响应失败：{error}"))?;
                    return serde_json::from_slice::<T>(&bytes)
                        .map_err(|error| format!("解析 GitHub API 响应失败：{error}"));
                }

                let remaining = response
                    .headers()
                    .get("x-ratelimit-remaining")
                    .and_then(|value| value.to_str().ok())
                    .map(str::to_string);
                let retry_after = retry_after_secs(response.headers());
                let code = status.as_u16();
                let bytes = response.bytes().await.unwrap_or_default();
                let preview_len = bytes.len().min(8192);
                let remote_message =
                    serde_json::from_slice::<GithubErrorPayload>(&bytes[..preview_len])
                        .ok()
                        .and_then(|payload| payload.message);

                let lower = remote_message
                    .as_deref()
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                let rate_limited = code == 429
                    || (code == 403
                        && (remaining.as_deref() == Some("0")
                            || lower.contains("rate limit")
                            || lower.contains("abuse")));
                let transient = status.is_server_error()
                    || code == 408
                    || (code == 429 && retry_after.unwrap_or(0) <= 10);
                if transient && attempt < MAX_API_ATTEMPTS && !rate_limited {
                    let wait_secs = retry_after.unwrap_or_else(|| 1 + attempt as u64);
                    sleep(Duration::from_secs(wait_secs.min(5))).await;
                    continue;
                }
                if code == 429 && attempt < MAX_API_ATTEMPTS {
                    let wait_secs = retry_after.unwrap_or(2);
                    if wait_secs <= 10 {
                        sleep(Duration::from_secs(wait_secs)).await;
                        continue;
                    }
                }
                return Err(github_error_message(
                    status,
                    remaining.as_deref(),
                    remote_message.as_deref(),
                ));
            }
            Err(error) => {
                if attempt < MAX_API_ATTEMPTS {
                    sleep(Duration::from_millis(400 * attempt as u64)).await;
                    continue;
                }
                return Err(format!("请求 GitHub API 失败：{error}"));
            }
        }
    }
}

async fn fetch_contents(
    client: &Client,
    owner: &str,
    repo: &str,
    reference: &str,
    path: &str,
    token: Option<&str>,
    proxy: Option<&str>,
) -> Result<Vec<GithubContentEntry>, String> {
    github_get_json(
        client,
        contents_url(owner, repo, reference, path)?,
        token,
        proxy,
    )
    .await
}

async fn fetch_tree(
    client: &Client,
    owner: &str,
    repo: &str,
    tree_sha: &str,
    recursive: bool,
    token: Option<&str>,
    proxy: Option<&str>,
) -> Result<GithubTreeResponse, String> {
    let mut url = repo_api_url(owner, repo, &["git", "trees", tree_sha])?;
    if recursive {
        url.query_pairs_mut().append_pair("recursive", "1");
    }
    github_get_json(client, url, token, proxy).await
}

fn classify_remote_model_files(model_name: &str, files: &[String]) -> RemoteLive2DModelKind {
    let model_file = format!("{model_name}.model3.json");
    if files
        .iter()
        .any(|file| file.eq_ignore_ascii_case(&model_file))
    {
        return RemoteLive2DModelKind::Live2d;
    }
    if files.iter().any(|file| {
        let lower = file.to_ascii_lowercase();
        lower.ends_with(".skel") || lower.ends_with(".atlas")
    }) {
        return RemoteLive2DModelKind::Spine;
    }
    RemoteLive2DModelKind::Unknown
}

fn build_remote_model_info(name: String, files: &[String]) -> RemoteLive2DModelInfo {
    let kind = classify_remote_model_files(&name, files);
    RemoteLive2DModelInfo {
        name,
        supported: kind == RemoteLive2DModelKind::Live2d,
        kind,
    }
}

/// 将角色父级目录的树条目归并为「角色目录名 -> 目录内相对文件路径列表」
fn collect_role_files(entries: Vec<GithubTreeEntry>) -> HashMap<String, Vec<String>> {
    let mut model_files: HashMap<String, Vec<String>> = HashMap::new();
    for entry in entries {
        let Some(path) = entry.path.as_deref() else {
            continue;
        };
        let (model_name, rest) = match path.split_once('/') {
            Some((model, rest)) => (model, Some(rest)),
            None => {
                if entry.kind.as_deref() != Some("tree") {
                    continue;
                }
                (path, None)
            }
        };
        if validate_model_name(model_name).is_err() {
            continue;
        }
        let files = model_files.entry(model_name.to_string()).or_default();
        if entry.kind.as_deref() == Some("blob") {
            if let Some(rest) = rest {
                files.push(rest.to_string());
            }
        }
    }
    model_files
}

fn parse_github_repository_input(input: &str) -> Result<(String, String), String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("请输入 GitHub 仓库地址，例如 https://github.com/owner/repo".to_string());
    }
    let without_query = trimmed.split(['?', '#']).next().unwrap_or(trimmed).trim();
    let path = if let Some(rest) = without_query
        .strip_prefix("https://github.com/")
        .or_else(|| without_query.strip_prefix("http://github.com/"))
        .or_else(|| without_query.strip_prefix("https://www.github.com/"))
        .or_else(|| without_query.strip_prefix("github.com/"))
        .or_else(|| without_query.strip_prefix("www.github.com/"))
    {
        rest
    } else if without_query.contains("://") || without_query.starts_with("git@") {
        return Err("仅支持 github.com 仓库地址或 owner/repo 格式".to_string());
    } else {
        without_query
    };
    let path = path.trim().trim_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path).trim_matches('/');
    let mut parts = path.split('/');
    let owner = parts.next().unwrap_or_default();
    let repo = parts.next().unwrap_or_default();
    if owner.is_empty() || repo.is_empty() || parts.next().is_some() {
        return Err("GitHub 仓库地址格式无效，应为 https://github.com/owner/repo".to_string());
    }
    Ok((validate_owner(owner)?, validate_repo_segment(repo)?))
}

pub(crate) fn validate_owner(owner: &str) -> Result<String, String> {
    let owner = owner.trim();
    if owner.is_empty() || owner.len() > 100 || owner.starts_with('.') {
        return Err(format!("GitHub 仓库所有者名称无效：{owner}"));
    }
    if !owner
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err(format!("GitHub 仓库所有者名称包含不支持的字符：{owner}"));
    }
    Ok(owner.to_string())
}

pub(crate) fn validate_repo_segment(repo: &str) -> Result<String, String> {
    let repo = repo.trim();
    if repo.is_empty() || repo.len() > 128 || repo.starts_with('.') || matches!(repo, "." | "..") {
        return Err(format!("GitHub 仓库名无效：{repo}"));
    }
    if !repo
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || matches!(character, '_' | '-' | '.'))
    {
        return Err(format!("GitHub 仓库名包含不支持的字符：{repo}"));
    }
    Ok(repo.to_string())
}

pub(crate) fn validate_branch(reference: &str) -> Result<String, String> {
    let reference = reference.trim();
    if reference.is_empty() || reference.len() > 200 {
        return Err("GitHub 分支名称无效".to_string());
    }
    if reference.starts_with('/')
        || reference.ends_with('/')
        || reference.contains("..")
        || reference.contains("//")
        || !reference.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-' | '/')
        })
    {
        return Err(format!("GitHub 分支名称包含不支持的字符：{reference}"));
    }
    Ok(reference.to_string())
}

pub(crate) fn validate_commit_sha(commit_sha: &str) -> Result<String, String> {
    let commit_sha = commit_sha.trim();
    if !(7..=64).contains(&commit_sha.len())
        || !commit_sha
            .chars()
            .all(|character| character.is_ascii_hexdigit())
    {
        return Err("GitHub 提交标识无效".to_string());
    }
    Ok(commit_sha.to_string())
}

pub(crate) fn normalize_source(source: &Live2DSource) -> Result<Live2DSource, String> {
    let owner = validate_owner(&source.owner)?;
    let repo = validate_repo_segment(&source.repo)?;
    let branch = validate_branch(&source.branch)?;
    let roles_path = normalize_relative_dir_path(&source.roles_path, false)?;
    Ok(Live2DSource {
        owner,
        repo: repo.clone(),
        repo_name: repo,
        branch,
        roles_path,
    })
}

fn normalize_relative_dir_path(path: &str, allow_empty: bool) -> Result<String, String> {
    let trimmed = path.trim().trim_matches('/');
    if trimmed.is_empty() {
        if allow_empty {
            return Ok(String::new());
        }
        return Err("请选择仓库内的角色父级文件夹".to_string());
    }
    validate_relative_path(trimmed)?;
    Ok(trimmed.to_string())
}

pub(crate) fn validate_model_name(model_name: &str) -> Result<String, String> {
    let name = model_name.trim();
    if name.is_empty() || name.len() > 128 {
        return Err("角色目录名无效，请重新从列表选择".to_string());
    }
    if name.starts_with('.') || matches!(name, "." | "..") {
        return Err(format!("角色目录名非法：{model_name}"));
    }
    if !name
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || matches!(character, '_' | '-' | '.'))
    {
        return Err(format!("角色目录名包含不支持的字符：{model_name}"));
    }
    Ok(name.to_string())
}

pub(crate) fn validate_job_id(job_id: &str) -> Result<String, String> {
    let job_id = job_id.trim();
    if job_id.is_empty()
        || job_id.len() > 128
        || !job_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '_' | '-'))
    {
        return Err("下载任务标识无效".to_string());
    }
    Ok(job_id.to_string())
}

pub(crate) fn validate_relative_path(relative_path: &str) -> Result<Vec<String>, String> {
    if relative_path.is_empty() || relative_path.starts_with('/') || relative_path.contains('\\') {
        return Err(format!("远程文件路径非法：{relative_path}"));
    }
    let mut segments = Vec::new();
    for segment in relative_path.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(format!("远程文件路径非法：{relative_path}"));
        }
        if segment.ends_with('.') || segment.ends_with(' ') {
            return Err(format!("远程文件名不受支持：{relative_path}"));
        }
        if segment.chars().any(|character| {
            character.is_control() || matches!(character, '<' | '>' | ':' | '"' | '|' | '?' | '*')
        }) {
            return Err(format!("远程文件名包含非法字符：{relative_path}"));
        }
        segments.push(segment.to_string());
    }
    if segments.len() > MAX_DEPTH {
        return Err(format!("远程文件目录层级过深：{relative_path}"));
    }
    Ok(segments)
}

pub(crate) async fn resolve_commit_sha(
    client: &Client,
    source: &Live2DSource,
    token: Option<&str>,
    proxy: Option<&str>,
) -> Result<String, String> {
    let mut url = repo_api_url(&source.owner, &source.repo, &["commits"])?;
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("sha", &source.branch);
        query.append_pair("per_page", "1");
    }
    let commits: Vec<GithubCommitEntry> = github_get_json(client, url, token, proxy).await?;
    let commit_sha = commits
        .into_iter()
        .find_map(|commit| commit.sha)
        .ok_or_else(|| format!("未找到 GitHub 分支对应的提交：{}", source.branch))?;
    validate_commit_sha(&commit_sha)
}

pub(crate) async fn collect_remote_files(
    client: &Client,
    source: &Live2DSource,
    model_name: &str,
    commit_sha: &str,
    token: Option<&str>,
    proxy: Option<&str>,
) -> Result<Vec<RemoteFile>, String> {
    let commit_sha = validate_commit_sha(commit_sha)?;
    let role_path = format!("{}/{}", source.roles_path, model_name);
    let role_prefix = format!("{role_path}/");
    let mut pending = vec![(role_path.clone(), 0usize)];
    let mut visited_dirs = HashSet::new();
    let mut files = Vec::new();

    while let Some((directory, depth)) = pending.pop() {
        if !visited_dirs.insert(directory.clone()) {
            continue;
        }
        let entries = fetch_contents(
            client,
            &source.owner,
            &source.repo,
            &commit_sha,
            &directory,
            token,
            proxy,
        )
        .await?;
        for entry in entries {
            let kind = entry.kind.as_deref().unwrap_or_default();
            let Some(path) = entry.path else {
                continue;
            };
            if path == role_path {
                continue;
            }
            if !path.starts_with(&role_prefix) {
                return Err(format!("GitHub 返回了超出角色目录的文件路径：{path}"));
            }
            match kind {
                "dir" => {
                    if depth + 1 > MAX_DEPTH {
                        return Err(format!("角色目录层级过深：{path}"));
                    }
                    pending.push((path, depth + 1));
                }
                "file" => {
                    let relative_path = path
                        .strip_prefix(&role_prefix)
                        .filter(|relative| !relative.is_empty())
                        .ok_or_else(|| format!("远程文件路径无效：{path}"))?
                        .to_string();
                    validate_relative_path(&relative_path)?;
                    files.push(RemoteFile {
                        relative_path,
                        size: entry.size.unwrap_or(0),
                    });
                    if files.len() > MAX_FILES {
                        return Err(format!(
                            "角色目录文件数量超过上限（{MAX_FILES}）：{model_name}"
                        ));
                    }
                }
                _ => {}
            }
        }
    }

    if files.is_empty() {
        return Err(format!("GitHub 角色目录中没有可下载的文件：{model_name}"));
    }
    files.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(files)
}

/// 解析 GitHub 仓库地址并读取规范仓库名与默认分支
#[tauri::command]
pub async fn resolve_github_repository(
    input: String,
    token: Option<String>,
    proxy: Option<String>,
) -> Result<GithubRepositoryInfo, String> {
    let (owner, repo) = parse_github_repository_input(&input)?;
    let client = build_client(Duration::from_secs(30))?;
    let token = github_token(token);
    let proxy = normalize_proxy(proxy);
    let url = repo_api_url(&owner, &repo, &[])?;
    let payload: GithubRepositoryPayload =
        github_get_json(&client, url, token.as_deref(), proxy.as_deref())
            .await
            .map_err(|error| format!("解析 GitHub 仓库失败：{error}"))?;
    let canonical_owner = payload
        .full_name
        .as_deref()
        .and_then(|full_name| full_name.split_once('/'))
        .map(|(owner, _)| owner.to_string())
        .unwrap_or(owner);
    let repo_name = payload
        .name
        .filter(|name| validate_repo_segment(name).is_ok())
        .unwrap_or(repo);
    let owner = validate_owner(&canonical_owner)?;
    let repo_name = validate_repo_segment(&repo_name)?;
    let default_branch = payload
        .default_branch
        .map(|branch| validate_branch(&branch))
        .transpose()?
        .unwrap_or_else(|| "main".to_string());
    let html_url = payload
        .html_url
        .filter(|url| url.starts_with("https://github.com/"))
        .unwrap_or_else(|| format!("https://github.com/{owner}/{repo_name}"));
    Ok(GithubRepositoryInfo {
        owner,
        repo: repo_name.clone(),
        repo_name,
        default_branch,
        html_url,
    })
}

/// 读取 GitHub 仓库分支列表（分页读取，最多 10 页）
#[tauri::command]
pub async fn list_github_branches(
    owner: String,
    repo: String,
    token: Option<String>,
    proxy: Option<String>,
) -> Result<Vec<String>, String> {
    let owner = validate_owner(&owner)?;
    let repo = validate_repo_segment(&repo)?;
    let client = build_client(Duration::from_secs(30))?;
    let token = github_token(token);
    let proxy = normalize_proxy(proxy);
    let mut branches = Vec::new();
    for page in 1..=10u32 {
        let mut url = repo_api_url(&owner, &repo, &["branches"])?;
        {
            let mut query = url.query_pairs_mut();
            query.append_pair("per_page", "100");
            query.append_pair("page", &page.to_string());
        }
        let entries: Vec<GithubBranchEntry> =
            github_get_json(&client, url, token.as_deref(), proxy.as_deref())
                .await
                .map_err(|error| format!("获取 GitHub 分支列表失败：{error}"))?;
        let count = entries.len();
        for entry in entries {
            let Some(name) = entry.name else {
                continue;
            };
            let Ok(name) = validate_branch(&name) else {
                continue;
            };
            branches.push(name);
        }
        if count < 100 {
            break;
        }
    }
    branches.sort_by(|left, right| left.to_lowercase().cmp(&right.to_lowercase()));
    branches.dedup();
    Ok(branches)
}

/// 按目录层级浏览 GitHub 仓库中的子目录，用于选择角色父级文件夹
#[tauri::command]
pub async fn list_github_directories(
    owner: String,
    repo: String,
    reference: String,
    path: String,
    token: Option<String>,
    proxy: Option<String>,
) -> Result<GithubDirectoryListing, String> {
    let owner = validate_owner(&owner)?;
    let repo = validate_repo_segment(&repo)?;
    let reference = validate_branch(&reference)?;
    let normalized_path = normalize_relative_dir_path(&path, true)?;
    let client = build_client(Duration::from_secs(30))?;
    let token = github_token(token);
    let proxy = normalize_proxy(proxy);
    let entries = fetch_contents(
        &client,
        &owner,
        &repo,
        &reference,
        &normalized_path,
        token.as_deref(),
        proxy.as_deref(),
    )
    .await?;
    let prefix = if normalized_path.is_empty() {
        String::new()
    } else {
        format!("{normalized_path}/")
    };
    let mut directories = Vec::new();
    for entry in entries {
        if entry.kind.as_deref() != Some("dir") {
            continue;
        }
        let Some(name) = entry.name else {
            continue;
        };
        let Some(entry_path) = entry.path else {
            continue;
        };
        let Some(relative) = entry_path
            .strip_prefix(&prefix)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        if relative.contains('/') || validate_relative_path(&entry_path).is_err() {
            continue;
        }
        if name.starts_with('.') && name != "." {
            // 隐藏目录仍可展示，但跳过 .git 等明显内部目录
            if name == ".git" {
                continue;
            }
        }
        directories.push(GithubDirectoryEntry {
            name,
            path: entry_path,
        });
    }
    directories.sort_by(|left, right| left.name.to_lowercase().cmp(&right.name.to_lowercase()));
    Ok(GithubDirectoryListing {
        path: normalized_path,
        entries: directories,
    })
}

/// 预检查下载源角色父级文件夹下的每个角色目录是否为受支持的 Live2D 模型（区分 Spine 等非 Live2D 资源）
#[tauri::command]
pub async fn inspect_remote_live2d_models(
    source: Live2DSource,
    token: Option<String>,
    proxy: Option<String>,
) -> Result<Vec<RemoteLive2DModelInfo>, String> {
    let source = normalize_source(&source)?;
    let client = build_client(Duration::from_secs(30))?;
    let token = github_token(token);
    let token = token.as_deref();
    let proxy = normalize_proxy(proxy);
    let proxy = proxy.as_deref();
    let commit_sha = resolve_commit_sha(&client, &source, token, proxy)
        .await
        .map_err(|error| format!("读取远程角色目录信息失败：{error}"))?;
    let segments = validate_relative_path(&source.roles_path)?;
    let mut roles_tree_sha = commit_sha.clone();
    for segment in &segments {
        let tree = fetch_tree(
            &client,
            &source.owner,
            &source.repo,
            &roles_tree_sha,
            false,
            token,
            proxy,
        )
        .await
        .map_err(|error| format!("读取远程角色目录信息失败：{error}"))?;
        let next_sha = tree
            .tree
            .unwrap_or_default()
            .into_iter()
            .find(|entry| {
                entry.kind.as_deref() == Some("tree")
                    && entry.path.as_deref() == Some(segment.as_str())
            })
            .and_then(|entry| entry.sha);
        roles_tree_sha = next_sha
            .ok_or_else(|| format!("GitHub 仓库中未找到角色父级文件夹：{}", source.roles_path))?;
    }
    let roles_tree = fetch_tree(
        &client,
        &source.owner,
        &source.repo,
        &roles_tree_sha,
        true,
        token,
        proxy,
    )
    .await
    .map_err(|error| format!("读取远程角色目录列表失败：{error}"))?;
    let truncated = roles_tree.truncated.unwrap_or(false);
    let entries = roles_tree.tree.unwrap_or_default();

    if truncated {
        // 截断的递归树仍覆盖了大部分角色目录：优先复用已取回的树条目，避免逐个角色目录再发请求
        let tree_files = collect_role_files(entries);
        let role_entries = fetch_contents(
            &client,
            &source.owner,
            &source.repo,
            &commit_sha,
            &source.roles_path,
            token,
            proxy,
        )
        .await
        .map_err(|error| format!("读取远程角色目录列表失败：{error}"))?;
        let mut roles: Vec<String> = role_entries
            .into_iter()
            .filter(|entry| entry.kind.as_deref() == Some("dir"))
            .filter_map(|entry| entry.name)
            .filter(|name| validate_model_name(name).is_ok())
            .collect();
        roles.sort();
        roles.dedup();
        let mut models = Vec::with_capacity(roles.len());
        for name in roles {
            if let Some(files) = tree_files.get(&name) {
                if !files.is_empty() {
                    models.push(build_remote_model_info(name, files));
                    continue;
                }
            }
            // 仅对截断树未覆盖到的角色目录补充一次目录查询，并做短暂间隔避免触发 GitHub 次级限流
            sleep(Duration::from_millis(150)).await;
            let path = format!("{}/{}", source.roles_path, name);
            let files = match fetch_contents(
                &client,
                &source.owner,
                &source.repo,
                &commit_sha,
                &path,
                token,
                proxy,
            )
            .await
            {
                Ok(entries) => entries
                    .into_iter()
                    .filter(|entry| entry.kind.as_deref() == Some("file"))
                    .filter_map(|entry| entry.name)
                    .collect::<Vec<_>>(),
                Err(_) => Vec::new(),
            };
            models.push(build_remote_model_info(name, &files));
        }
        return Ok(models);
    }

    let model_files = collect_role_files(entries);
    let mut models: Vec<RemoteLive2DModelInfo> = model_files
        .into_iter()
        .map(|(name, files)| build_remote_model_info(name, &files))
        .collect();
    models.sort_by(|left, right| left.name.cmp(&right.name));
    Ok(models)
}

/// 按下载源读取角色父级文件夹下的角色目录名
#[tauri::command]
pub async fn list_remote_live2d_models(
    source: Live2DSource,
    token: Option<String>,
    proxy: Option<String>,
) -> Result<Vec<String>, String> {
    let source = normalize_source(&source)?;
    let client = build_client(Duration::from_secs(30))?;
    let token = github_token(token);
    let proxy = normalize_proxy(proxy);
    let entries = fetch_contents(
        &client,
        &source.owner,
        &source.repo,
        &source.branch,
        &source.roles_path,
        token.as_deref(),
        proxy.as_deref(),
    )
    .await
    .map_err(|error| format!("获取远程角色列表失败：{error}"))?;
    let mut models: Vec<String> = entries
        .into_iter()
        .filter(|entry| entry.kind.as_deref() == Some("dir"))
        .filter_map(|entry| entry.name)
        .filter_map(|name| validate_model_name(&name).ok())
        .collect();
    models.sort();
    models.dedup();
    Ok(models)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_repository_inputs() {
        assert_eq!(
            parse_github_repository_input("https://github.com/Owner/repo.git").unwrap(),
            ("Owner".to_string(), "repo".to_string())
        );
        assert_eq!(
            parse_github_repository_input("owner/repo").unwrap(),
            ("owner".to_string(), "repo".to_string())
        );
        assert!(parse_github_repository_input("https://gitlab.com/owner/repo").is_err());
        assert!(parse_github_repository_input("owner/repo/extra").is_err());
    }

    #[test]
    fn classifies_remote_model_kinds() {
        let live2d_files = vec![
            "300101_zhujue.model3.json".to_string(),
            "textures/texture_00.png".to_string(),
        ];
        assert_eq!(
            classify_remote_model_files("300101_zhujue", &live2d_files),
            RemoteLive2DModelKind::Live2d
        );
        let spine_files = vec![
            "300101_zhujue.skel".to_string(),
            "300101_zhujue.atlas".to_string(),
        ];
        assert_eq!(
            classify_remote_model_files("300101_zhujue", &spine_files),
            RemoteLive2DModelKind::Spine
        );
        let unknown_files = vec!["readme.txt".to_string()];
        assert_eq!(
            classify_remote_model_files("300101_zhujue", &unknown_files),
            RemoteLive2DModelKind::Unknown
        );
    }

    #[test]
    fn validates_unsafe_names_and_paths() {
        assert!(validate_model_name("300301_hujisheng").is_ok());
        assert!(validate_model_name("../escape").is_err());
        assert!(validate_relative_path("textures/a.png").is_ok());
        assert!(validate_relative_path("../a.png").is_err());
        assert!(validate_relative_path("a\\b.png").is_err());
    }

    #[test]
    fn builds_commit_pinned_raw_url() {
        let source = normalize_source(&Live2DSource {
            owner: "myssal".to_string(),
            repo: "Reverse-1999-CN-Asset".to_string(),
            repo_name: String::new(),
            branch: "master".to_string(),
            roles_path: "live2d/roles".to_string(),
        })
        .unwrap();
        let url = raw_file_url(
            &source,
            "0123456789abcdef0123456789abcdef01234567",
            "300301",
            "textures/a b.png",
        )
        .unwrap();
        assert_eq!(
            url.as_str(),
            "https://raw.githubusercontent.com/myssal/Reverse-1999-CN-Asset/0123456789abcdef0123456789abcdef01234567/live2d/roles/300301/textures/a%20b.png"
        );
    }
}
