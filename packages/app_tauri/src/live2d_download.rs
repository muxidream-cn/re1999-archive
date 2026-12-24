use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::header::{
    ACCEPT_ENCODING, CONTENT_LENGTH, CONTENT_RANGE, ETAG, IF_RANGE, LAST_MODIFIED, RANGE,
    RETRY_AFTER, USER_AGENT,
};
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tokio::time::sleep;

use crate::github_proxy::{apply as apply_github_proxy, normalize_proxy};
use crate::live2d_remote::{
    build_client, collect_remote_files, github_token, normalize_source, raw_file_url,
    resolve_commit_sha, validate_commit_sha, validate_job_id, validate_model_name,
    validate_relative_path, Live2DSource,
};

const EVENT_PROGRESS: &str = "live2d-download-progress";
const EVENT_JOB: &str = "live2d-download-job";
const EVENT_REMOVED: &str = "live2d-download-removed";
const STAGING_ROOT: &str = ".live2d-downloads";
const MAX_FILE_ATTEMPTS: usize = 4;
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(200);
const USER_AGENT_VALUE: &str = "re1999-archive-live2d-downloader";

static JOB_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Live2DDownloadStatus {
    Running,
    Interrupted,
    Failed,
    Committing,
    Completed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Live2DDownloadFileState {
    Pending,
    Downloading,
    Completed,
    Failed,
    Committed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredFile {
    relative_path: String,
    state: Live2DDownloadFileState,
    downloaded_bytes: u64,
    total_bytes: u64,
    attempts: u32,
    error: Option<String>,
    etag: Option<String>,
    last_modified: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredJob {
    id: String,
    version: u32,
    root: String,
    source: Live2DSource,
    model_name: String,
    model_path: String,
    target_path: String,
    commit_sha: String,
    /// 创建任务时启用的 GitHub 代理前缀，续传时沿用；旧任务无此字段时视为直连
    #[serde(default)]
    proxy: Option<String>,
    overwrite: bool,
    status: Live2DDownloadStatus,
    current_file: Option<String>,
    error: Option<String>,
    files: Vec<StoredFile>,
    created_at: u64,
    updated_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Live2DDownloadFileSnapshot {
    pub relative_path: String,
    pub state: Live2DDownloadFileState,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub attempts: u32,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Live2DDownloadJob {
    pub id: String,
    pub root: String,
    pub source: Live2DSource,
    pub model_name: String,
    pub model_path: String,
    pub target_path: String,
    pub status: Live2DDownloadStatus,
    pub completed_files: usize,
    pub total_files: usize,
    pub bytes_downloaded: u64,
    pub total_bytes: u64,
    pub current_file: Option<String>,
    pub files: Vec<Live2DDownloadFileSnapshot>,
    pub error: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Live2DDownloadProgress {
    pub job_id: String,
    pub status: Live2DDownloadStatus,
    pub completed_files: usize,
    pub total_files: usize,
    pub bytes_downloaded: u64,
    pub total_bytes: u64,
    pub current_file: Option<String>,
    pub failed_files: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Live2DDownloadRemoved {
    job_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartLive2DDownloadRequest {
    pub root: String,
    pub source: Live2DSource,
    pub model_name: String,
    pub overwrite: bool,
}

struct JobControl {
    cancelled: AtomicBool,
}

impl JobControl {
    fn new() -> Self {
        Self {
            cancelled: AtomicBool::new(false),
        }
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }
}

struct JobEntry {
    job: StoredJob,
    control: Arc<JobControl>,
    running: bool,
    handle: Option<tauri::async_runtime::JoinHandle<()>>,
}

struct ManagerInner {
    jobs: Mutex<HashMap<String, JobEntry>>,
}

#[derive(Clone)]
pub struct Live2DDownloadManager {
    inner: Arc<ManagerInner>,
}

impl Live2DDownloadManager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(ManagerInner {
                jobs: Mutex::new(HashMap::new()),
            }),
        }
    }

    fn lock(&self) -> Result<MutexGuard<'_, HashMap<String, JobEntry>>, String> {
        self.inner
            .jobs
            .lock()
            .map_err(|_| "下载任务管理器状态异常".to_string())
    }

    fn get_job(&self, job_id: &str) -> Result<StoredJob, String> {
        let jobs = self.lock()?;
        jobs.get(job_id)
            .map(|entry| entry.job.clone())
            .ok_or_else(|| "下载任务不存在或已结束".to_string())
    }

    fn mutate_job<F>(&self, job_id: &str, mutate: F, persist: bool) -> Result<StoredJob, String>
    where
        F: FnOnce(&mut StoredJob),
    {
        let job = {
            let mut jobs = self.lock()?;
            let entry = jobs
                .get_mut(job_id)
                .ok_or_else(|| "下载任务不存在或已结束".to_string())?;
            mutate(&mut entry.job);
            entry.job.updated_at = now_millis();
            entry.job.clone()
        };
        if persist && job.status != Live2DDownloadStatus::Completed {
            if let Err(error) = persist_job(&job) {
                let _ = self.set_error_only(job_id, error.clone());
                return Err(error);
            }
        }
        Ok(job)
    }

    fn set_error_only(&self, job_id: &str, error: String) -> Result<(), String> {
        let mut jobs = self.lock()?;
        if let Some(entry) = jobs.get_mut(job_id) {
            entry.job.error = Some(error);
        }
        Ok(())
    }

    fn snapshot(&self, job_id: &str) -> Result<Live2DDownloadJob, String> {
        Ok(self.get_job(job_id)?.snapshot())
    }

    fn progress_snapshot(&self, job_id: &str) -> Result<Live2DDownloadProgress, String> {
        Ok(self.get_job(job_id)?.progress())
    }

    fn set_file_progress(
        &self,
        job_id: &str,
        index: usize,
        downloaded_bytes: u64,
    ) -> Result<(), String> {
        self.mutate_job(
            job_id,
            |job| {
                if let Some(file) = job.files.get_mut(index) {
                    file.downloaded_bytes = downloaded_bytes;
                }
            },
            false,
        )?;
        Ok(())
    }
}

impl StoredFile {
    fn snapshot(&self) -> Live2DDownloadFileSnapshot {
        Live2DDownloadFileSnapshot {
            relative_path: self.relative_path.clone(),
            state: self.state.clone(),
            downloaded_bytes: self.downloaded_bytes,
            total_bytes: self.total_bytes,
            attempts: self.attempts,
            error: self.error.clone(),
        }
    }

    fn is_finished(&self) -> bool {
        matches!(
            self.state,
            Live2DDownloadFileState::Completed | Live2DDownloadFileState::Committed
        )
    }
}

impl StoredJob {
    fn snapshot(&self) -> Live2DDownloadJob {
        let completed_files = self.files.iter().filter(|file| file.is_finished()).count();
        let total_files = self.files.len();
        let bytes_downloaded = self
            .files
            .iter()
            .map(|file| {
                if file.is_finished() {
                    file.total_bytes.max(file.downloaded_bytes)
                } else {
                    file.downloaded_bytes
                }
            })
            .sum::<u64>();
        let total_bytes = self.files.iter().map(|file| file.total_bytes).sum::<u64>();
        Live2DDownloadJob {
            id: self.id.clone(),
            root: self.root.clone(),
            source: self.source.clone(),
            model_name: self.model_name.clone(),
            model_path: self.model_path.clone(),
            target_path: self.target_path.clone(),
            status: self.status.clone(),
            completed_files,
            total_files,
            bytes_downloaded,
            total_bytes,
            current_file: self.current_file.clone(),
            files: self.files.iter().map(StoredFile::snapshot).collect(),
            error: self.error.clone(),
            created_at: self.created_at,
            updated_at: self.updated_at,
        }
    }

    fn progress(&self) -> Live2DDownloadProgress {
        let snapshot = self.snapshot();
        Live2DDownloadProgress {
            job_id: self.id.clone(),
            status: self.status.clone(),
            completed_files: snapshot.completed_files,
            total_files: snapshot.total_files,
            bytes_downloaded: snapshot.bytes_downloaded,
            total_bytes: snapshot.total_bytes,
            current_file: snapshot.current_file,
            failed_files: snapshot
                .files
                .iter()
                .filter(|file| file.state == Live2DDownloadFileState::Failed)
                .count(),
            error: snapshot.error,
        }
    }
}

enum JobRunError {
    Cancelled,
    Failed(String),
}

enum StreamFailure {
    Cancelled,
    Retryable(String),
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn generate_job_id() -> String {
    let millis = now_millis();
    let counter = JOB_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("live2d-{millis}-{}-{counter}", std::process::id())
}

fn strip_verbatim_prefix(path: &Path) -> String {
    #[cfg(target_os = "windows")]
    {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{rest}");
        }
        if let Some(rest) = text.strip_prefix(r"\\?\") {
            return rest.to_string();
        }
        return text.to_string();
    }
    #[cfg(not(target_os = "windows"))]
    {
        path.to_string_lossy().to_string()
    }
}

fn canonicalize_root(root: &str) -> Result<(PathBuf, String), String> {
    let root = root.trim();
    if root.is_empty() {
        return Err("请先设置 Live2D 资源文件夹".to_string());
    }
    let path = Path::new(root);
    if !path.is_dir() {
        return Err(format!("Live2D 资源目录不存在或不是文件夹：{root}"));
    }
    let canonical =
        fs::canonicalize(path).map_err(|error| format!("解析 Live2D 资源目录失败：{error}"))?;
    let text = strip_verbatim_prefix(&canonical);
    Ok((canonical, text))
}

fn staging_base(root: &Path) -> PathBuf {
    root.join(STAGING_ROOT)
}

fn staging_dir(root: &Path, job_id: &str) -> PathBuf {
    staging_base(root).join(job_id)
}

fn staging_dir_for_job(job: &StoredJob) -> PathBuf {
    PathBuf::from(&job.root).join(STAGING_ROOT).join(&job.id)
}

fn job_json_path(staging: &Path) -> PathBuf {
    staging.join("job.json")
}

fn ensure_real_directory(path: &Path, label: &str) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(format!("{label}不能是符号链接：{}", path.display()));
            }
            if !meta.is_dir() {
                return Err(format!("{label}不是文件夹：{}", path.display()));
            }
            Ok(())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir(path).map_err(|create_error| {
                format!("创建{label}失败（{}）：{create_error}", path.display())
            })
        }
        Err(error) => Err(format!("检查{label}失败：{error}")),
    }
}

fn ensure_staging_root(root: &Path, job_id: &str) -> Result<PathBuf, String> {
    // Windows 下 canonicalize 会带 `\\?\` 前缀，而 job.root 存的是无前缀路径，
    // 必须先规范化根目录再与规范化后的暂存目录比较
    let canonical_root =
        fs::canonicalize(root).map_err(|error| format!("解析 Live2D 资源根目录失败：{error}"))?;
    let base = staging_base(root);
    ensure_real_directory(&base, "下载暂存目录")?;
    let canonical_base =
        fs::canonicalize(&base).map_err(|error| format!("解析下载暂存目录失败：{error}"))?;
    if !canonical_base.starts_with(&canonical_root) {
        return Err("下载暂存目录超出资源根目录，已拒绝访问".to_string());
    }
    let job_dir = base.join(job_id);
    ensure_real_directory(&job_dir, "任务暂存目录")?;
    let canonical_job =
        fs::canonicalize(&job_dir).map_err(|error| format!("解析任务暂存目录失败：{error}"))?;
    if !canonical_job.starts_with(&canonical_base) {
        return Err("任务暂存目录越界，已拒绝访问".to_string());
    }
    Ok(job_dir)
}

fn ensure_subdirectory(base: &Path, segments: &[String]) -> Result<PathBuf, String> {
    let mut current = base.to_path_buf();
    for segment in segments {
        current.push(segment);
        ensure_real_directory(&current, "暂存子目录")?;
    }
    let canonical_base =
        fs::canonicalize(base).map_err(|error| format!("解析暂存目录失败：{error}"))?;
    let canonical_current =
        fs::canonicalize(&current).map_err(|error| format!("解析暂存子目录失败：{error}"))?;
    if !canonical_current.starts_with(&canonical_base) {
        return Err("暂存文件路径越界，已拒绝访问".to_string());
    }
    Ok(current)
}

fn staging_file_paths(staging: &Path, relative_path: &str) -> Result<(PathBuf, PathBuf), String> {
    let segments = validate_relative_path(relative_path)?;
    let file_name = segments
        .last()
        .cloned()
        .ok_or_else(|| "远程文件路径为空".to_string())?;
    let parent_segments = &segments[..segments.len() - 1];
    let completed_base = ensure_subdirectory(staging, &["files".to_string()])?;
    let completed_parent = ensure_subdirectory(&completed_base, parent_segments)?;
    let parts_base = ensure_subdirectory(staging, &["parts".to_string()])?;
    let parts_parent = ensure_subdirectory(&parts_base, parent_segments)?;
    Ok((
        completed_parent.join(&file_name),
        parts_parent.join(format!("{file_name}.part")),
    ))
}

fn persist_job(job: &StoredJob) -> Result<(), String> {
    let staging = ensure_staging_root(Path::new(&job.root), &job.id)?;
    let json =
        serde_json::to_vec_pretty(job).map_err(|error| format!("序列化下载任务失败：{error}"))?;
    let target = job_json_path(&staging);
    let temp = staging.join(format!(".job-{}.tmp", std::process::id()));
    fs::write(&temp, json).map_err(|error| format!("写入下载任务元数据失败：{error}"))?;
    if let Err(first_error) = fs::rename(&temp, &target) {
        let _ = fs::remove_file(&target);
        fs::rename(&temp, &target).map_err(|second_error| {
            let _ = fs::remove_file(&temp);
            format!("保存下载任务元数据失败：{first_error} / {second_error}")
        })?;
    }
    Ok(())
}

fn cleanup_staging(root: &Path, job_id: &str) -> Result<(), String> {
    let base = staging_base(root);
    let job_dir = base.join(job_id);
    match fs::symlink_metadata(&job_dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                fs::remove_file(&job_dir)
                    .map_err(|error| format!("清理任务暂存链接失败：{error}"))?;
            } else if meta.is_dir() {
                fs::remove_dir_all(&job_dir)
                    .map_err(|error| format!("清理任务暂存目录失败：{error}"))?;
            } else {
                fs::remove_file(&job_dir)
                    .map_err(|error| format!("清理任务暂存文件失败：{error}"))?;
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("检查任务暂存目录失败：{error}")),
    }
    Ok(())
}

fn validate_target_before_download(
    root: &Path,
    repo_name: &str,
    model_name: &str,
    relative_path: &str,
    overwrite: bool,
) -> Result<(), String> {
    let segments = validate_relative_path(relative_path)?;
    let mut current = root.to_path_buf();
    for directory in [repo_name, model_name] {
        current.push(directory);
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err(format!(
                        "目标目录包含符号链接，已拒绝写入：{}",
                        current.display()
                    ));
                }
                if !meta.is_dir() {
                    return Err(format!("目标路径不是文件夹：{}", current.display()));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
            Err(error) => return Err(format!("检查目标目录失败：{error}")),
        }
    }

    let mut target = root.join(repo_name).join(model_name);
    for segment in &segments[..segments.len() - 1] {
        target.push(segment);
        match fs::symlink_metadata(&target) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err(format!(
                        "目标目录包含符号链接，已拒绝写入：{}",
                        target.display()
                    ));
                }
                if !meta.is_dir() {
                    return Err(format!("目标路径不是文件夹：{}", target.display()));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
            Err(error) => return Err(format!("检查目标目录失败：{error}")),
        }
    }
    target.push(segments.last().unwrap());
    match fs::symlink_metadata(&target) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "目标文件是符号链接，已拒绝写入：{}",
                    target.display()
                ));
            }
            if meta.is_dir() {
                return Err(format!("目标路径不是文件：{}", target.display()));
            }
            if !overwrite {
                return Err(format!(
                    "目标文件已存在，请确认后再覆盖：{repo_name}/{model_name}/{relative_path}"
                ));
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("检查目标文件失败：{error}")),
    }
    Ok(())
}

fn reconcile_job_files(job: &mut StoredJob, reset_failed: bool) -> Result<(), String> {
    let staging = staging_dir_for_job(job);
    for file in &mut job.files {
        let (completed_path, part_path) = staging_file_paths(&staging, &file.relative_path)?;
        if file.state == Live2DDownloadFileState::Committed {
            file.error = None;
            continue;
        }
        if let Ok(meta) = fs::symlink_metadata(&completed_path) {
            if meta.file_type().is_symlink() {
                return Err("暂存完成文件是符号链接".to_string());
            }
            if meta.is_file() && (file.total_bytes == 0 || meta.len() == file.total_bytes) {
                file.state = Live2DDownloadFileState::Completed;
                file.downloaded_bytes = meta.len();
                if file.total_bytes == 0 {
                    file.total_bytes = meta.len();
                }
                file.error = None;
                continue;
            }
        }
        if file.state == Live2DDownloadFileState::Completed {
            file.state = Live2DDownloadFileState::Pending;
            file.downloaded_bytes = 0;
        } else if file.state == Live2DDownloadFileState::Downloading {
            file.state = Live2DDownloadFileState::Pending;
        }
        if reset_failed && file.state == Live2DDownloadFileState::Failed {
            file.state = Live2DDownloadFileState::Pending;
            file.error = None;
        }
        match fs::symlink_metadata(&part_path) {
            Ok(meta) => {
                if meta.file_type().is_symlink() || !meta.is_file() {
                    return Err("暂存续传文件状态异常".to_string());
                }
                let mut length = meta.len();
                if file.total_bytes > 0 && length > file.total_bytes {
                    fs::remove_file(&part_path)
                        .map_err(|error| format!("重置超长续传文件失败：{error}"))?;
                    length = 0;
                }
                file.downloaded_bytes = length;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                file.downloaded_bytes = 0;
            }
            Err(error) => return Err(format!("检查续传文件失败：{error}")),
        }
    }
    Ok(())
}

fn validate_loaded_job(mut job: StoredJob, root_text: &str) -> Result<StoredJob, String> {
    let job_id = validate_job_id(&job.id)?;
    job.id = job_id;
    job.source = normalize_source(&job.source)?;
    job.model_name = validate_model_name(&job.model_name)?;
    job.commit_sha = validate_commit_sha(&job.commit_sha)?;
    if job.root != root_text {
        job.root = root_text.to_string();
    }
    job.model_path = format!("{}/{}", job.source.repo_name, job.model_name);
    job.target_path = PathBuf::from(root_text)
        .join(&job.source.repo_name)
        .join(&job.model_name)
        .to_string_lossy()
        .to_string();
    job.current_file = None;
    if matches!(
        job.status,
        Live2DDownloadStatus::Running | Live2DDownloadStatus::Committing
    ) {
        job.status = Live2DDownloadStatus::Interrupted;
    }
    for file in &mut job.files {
        validate_relative_path(&file.relative_path)?;
        if file.state == Live2DDownloadFileState::Downloading {
            file.state = Live2DDownloadFileState::Pending;
        }
    }
    reconcile_job_files(&mut job, false)?;
    Ok(job)
}

fn load_persisted_job(
    canonical_root: &Path,
    root_text: &str,
    job_id: &str,
) -> Result<StoredJob, String> {
    let job_dir = staging_dir(canonical_root, job_id);
    let job_path = job_json_path(&job_dir);
    let bytes = fs::read(&job_path).map_err(|error| format!("读取下载任务元数据失败：{error}"))?;
    let job = serde_json::from_slice::<StoredJob>(&bytes)
        .map_err(|error| format!("解析下载任务元数据失败：{error}"))?;
    if job.id != job_id {
        return Err("下载任务元数据标识不一致".to_string());
    }
    validate_loaded_job(job, root_text)
}

fn load_persisted_jobs_into_manager(
    manager: &Live2DDownloadManager,
    canonical_root: &Path,
    root_text: &str,
) -> Result<(), String> {
    let base = staging_base(canonical_root);
    let metadata = match fs::symlink_metadata(&base) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("检查下载暂存目录失败：{error}")),
    };
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err("下载暂存目录状态异常".to_string());
    }
    let entries = fs::read_dir(&base).map_err(|error| format!("读取下载暂存目录失败：{error}"))?;
    for entry in entries.flatten() {
        if !entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
            continue;
        }
        let Some(job_id) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if validate_job_id(&job_id).is_err() {
            continue;
        }
        {
            let jobs = manager.lock()?;
            if jobs.contains_key(&job_id) {
                continue;
            }
        }
        if !job_json_path(&entry.path()).is_file() {
            continue;
        }
        match load_persisted_job(canonical_root, root_text, &job_id) {
            Ok(job) => {
                let completed_cleanup = job.status == Live2DDownloadStatus::Completed;
                if completed_cleanup {
                    let _ = cleanup_staging(canonical_root, &job_id);
                    continue;
                }
                let needs_persist =
                    job.status == Live2DDownloadStatus::Interrupted || job.current_file.is_none();
                if needs_persist {
                    let _ = persist_job(&job);
                }
                let mut jobs = manager.lock()?;
                jobs.entry(job_id).or_insert_with(|| JobEntry {
                    job,
                    control: Arc::new(JobControl::new()),
                    running: false,
                    handle: None,
                });
            }
            Err(error) => {
                eprintln!("跳过无法恢复的 Live2D 下载任务 {job_id}: {error}");
            }
        }
    }
    Ok(())
}

fn ensure_job_loaded(
    manager: &Live2DDownloadManager,
    canonical_root: &Path,
    root_text: &str,
    job_id: &str,
) -> Result<(), String> {
    {
        let jobs = manager.lock()?;
        if jobs.contains_key(job_id) {
            return Ok(());
        }
    }
    let job = load_persisted_job(canonical_root, root_text, job_id)?;
    let mut jobs = manager.lock()?;
    jobs.entry(job_id.to_string()).or_insert_with(|| JobEntry {
        job,
        control: Arc::new(JobControl::new()),
        running: false,
        handle: None,
    });
    Ok(())
}

fn emit_job(app: &AppHandle, snapshot: &Live2DDownloadJob) {
    let _ = app.emit(EVENT_JOB, snapshot);
}

fn emit_progress(app: &AppHandle, progress: &Live2DDownloadProgress) {
    let _ = app.emit(EVENT_PROGRESS, progress);
}

fn emit_removed(app: &AppHandle, job_id: &str) {
    let _ = app.emit(
        EVENT_REMOVED,
        Live2DDownloadRemoved {
            job_id: job_id.to_string(),
        },
    );
}

fn spawn_job(
    manager: Live2DDownloadManager,
    app: AppHandle,
    job_id: String,
    control: Arc<JobControl>,
) -> Result<(), String> {
    {
        let mut jobs = manager.lock()?;
        let entry = jobs
            .get_mut(&job_id)
            .ok_or_else(|| "下载任务不存在或已结束".to_string())?;
        entry.control = control.clone();
        entry.running = true;
        entry.handle = None;
    }
    let task_manager = manager.clone();
    let task_app = app.clone();
    let task_job_id = job_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        run_job(task_manager, task_app, task_job_id, control).await;
    });
    let mut jobs = manager.lock()?;
    if let Some(entry) = jobs.get_mut(&job_id) {
        if entry.status_is_running() {
            entry.handle = Some(handle);
        }
    }
    Ok(())
}

impl JobEntry {
    fn status_is_running(&self) -> bool {
        self.running && self.job.status == Live2DDownloadStatus::Running
    }
}

async fn run_job(
    manager: Live2DDownloadManager,
    app: AppHandle,
    job_id: String,
    control: Arc<JobControl>,
) {
    let result = execute_job(&manager, &app, &job_id, &control).await;
    if let Err(error) = result {
        if control.is_cancelled() {
            let _ = manager.lock().map(|mut jobs| {
                if let Some(entry) = jobs.get_mut(&job_id) {
                    entry.running = false;
                }
            });
            return;
        }
        let message = match error {
            JobRunError::Cancelled => "下载已取消".to_string(),
            JobRunError::Failed(message) => message,
        };
        let _ = fail_job(&manager, &app, &job_id, &message);
    }
    let _ = manager.lock().map(|mut jobs| {
        if let Some(entry) = jobs.get_mut(&job_id) {
            entry.running = false;
        }
    });
}

async fn execute_job(
    manager: &Live2DDownloadManager,
    app: &AppHandle,
    job_id: &str,
    control: &Arc<JobControl>,
) -> Result<(), JobRunError> {
    let initial_job = manager.get_job(job_id).map_err(JobRunError::Failed)?;
    let root_path = PathBuf::from(&initial_job.root);
    let staging = ensure_staging_root(&root_path, job_id).map_err(JobRunError::Failed)?;
    let client = build_client(Duration::from_secs(300)).map_err(JobRunError::Failed)?;
    let total_files = initial_job.files.len();

    for index in 0..total_files {
        if control.is_cancelled() {
            return Err(JobRunError::Cancelled);
        }
        let current = manager.get_job(job_id).map_err(JobRunError::Failed)?;
        if current.files[index].is_finished() {
            continue;
        }
        let relative_path = current.files[index].relative_path.clone();
        manager
            .mutate_job(
                job_id,
                |job| {
                    job.status = Live2DDownloadStatus::Running;
                    job.current_file = Some(relative_path.clone());
                    job.error = None;
                    if let Some(file) = job.files.get_mut(index) {
                        file.state = Live2DDownloadFileState::Downloading;
                        file.error = None;
                    }
                },
                true,
            )
            .map_err(JobRunError::Failed)?;
        emit_job(app, &manager.snapshot(job_id).map_err(JobRunError::Failed)?);

        match download_one_file(manager, app, job_id, index, control, &client, &staging).await {
            Ok(size) => {
                let job = manager
                    .mutate_job(
                        job_id,
                        |job| {
                            if let Some(file) = job.files.get_mut(index) {
                                file.state = Live2DDownloadFileState::Completed;
                                file.downloaded_bytes = size;
                                file.total_bytes = if file.total_bytes == 0 {
                                    size
                                } else {
                                    file.total_bytes
                                };
                                file.error = None;
                            }
                            job.current_file = None;
                        },
                        true,
                    )
                    .map_err(JobRunError::Failed)?;
                emit_job(app, &job.snapshot());
                emit_progress(app, &job.progress());
            }
            Err(error) => {
                let message = match error {
                    JobRunError::Cancelled => return Err(JobRunError::Cancelled),
                    JobRunError::Failed(message) => message,
                };
                let part_path = staging_file_paths(&staging, &relative_path)
                    .ok()
                    .map(|(_, part)| part);
                let partial_size = part_path
                    .and_then(|path| fs::metadata(path).ok().map(|meta| meta.len()))
                    .unwrap_or(0);
                let job = manager
                    .mutate_job(
                        job_id,
                        |job| {
                            if let Some(file) = job.files.get_mut(index) {
                                file.state = Live2DDownloadFileState::Failed;
                                file.downloaded_bytes = partial_size;
                                file.error = Some(message.clone());
                            }
                            job.current_file = None;
                        },
                        true,
                    )
                    .map_err(JobRunError::Failed)?;
                emit_job(app, &job.snapshot());
                emit_progress(app, &job.progress());
            }
        }
    }

    let job = manager.get_job(job_id).map_err(JobRunError::Failed)?;
    let failed_files = job
        .files
        .iter()
        .filter(|file| file.state == Live2DDownloadFileState::Failed)
        .count();
    if failed_files > 0 {
        let job = manager
            .mutate_job(
                job_id,
                |job| {
                    job.status = Live2DDownloadStatus::Failed;
                    job.current_file = None;
                    job.error = Some(format!(
                        "{failed_files} 个文件下载失败，可重试失败项继续续传"
                    ));
                },
                true,
            )
            .map_err(JobRunError::Failed)?;
        emit_job(app, &job.snapshot());
        emit_progress(app, &job.progress());
        return Ok(());
    }

    manager
        .mutate_job(
            job_id,
            |job| {
                job.status = Live2DDownloadStatus::Committing;
                job.current_file = None;
                job.error = None;
            },
            true,
        )
        .map_err(JobRunError::Failed)?;
    let committing = manager.get_job(job_id).map_err(JobRunError::Failed)?;
    emit_job(app, &committing.snapshot());
    commit_job_files(manager, app, job_id, &staging).await
}

async fn download_one_file(
    manager: &Live2DDownloadManager,
    app: &AppHandle,
    job_id: &str,
    index: usize,
    control: &Arc<JobControl>,
    client: &Client,
    staging: &Path,
) -> Result<u64, JobRunError> {
    let job = manager.get_job(job_id).map_err(JobRunError::Failed)?;
    let relative_path = job.files[index].relative_path.clone();
    let (completed_path, part_path) =
        staging_file_paths(staging, &relative_path).map_err(JobRunError::Failed)?;
    let mut last_error = "下载失败".to_string();

    for round in 0..MAX_FILE_ATTEMPTS {
        if control.is_cancelled() {
            return Err(JobRunError::Cancelled);
        }
        let job = manager.get_job(job_id).map_err(JobRunError::Failed)?;
        let file = job.files[index].clone();
        let expected_total = file.total_bytes;
        let part_len = match fs::symlink_metadata(&part_path) {
            Ok(meta) => {
                if meta.file_type().is_symlink() || !meta.is_file() {
                    return Err(JobRunError::Failed("暂存续传文件状态异常".to_string()));
                }
                meta.len()
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => 0,
            Err(error) => return Err(JobRunError::Failed(format!("检查续传文件失败：{error}"))),
        };
        if expected_total > 0 && part_len == expected_total {
            let size =
                finalize_part(completed_path.clone(), &part_path).map_err(JobRunError::Failed)?;
            return Ok(size);
        }
        let resume_from = if expected_total > 0 && part_len > expected_total {
            let _ = fs::remove_file(&part_path);
            0
        } else {
            part_len
        };

        let url = match raw_file_url(
            &job.source,
            &job.commit_sha,
            &job.model_name,
            &relative_path,
        ) {
            Ok(url) => apply_github_proxy(url.as_str(), job.proxy.as_deref()),
            Err(error) => return Err(JobRunError::Failed(error)),
        };
        let mut request = client
            .get(url)
            .header(USER_AGENT, USER_AGENT_VALUE)
            .header(ACCEPT_ENCODING, "identity");
        if resume_from > 0 {
            request = request.header(RANGE, format!("bytes={resume_from}-"));
            let validator = file
                .etag
                .as_deref()
                .filter(|value| !value.is_empty())
                .or_else(|| {
                    file.last_modified
                        .as_deref()
                        .filter(|value| !value.is_empty())
                });
            if let Some(validator) = validator {
                request = request.header(IF_RANGE, validator);
            }
        }

        manager
            .mutate_job(
                job_id,
                |job| {
                    if let Some(file) = job.files.get_mut(index) {
                        file.attempts = file.attempts.saturating_add(1);
                        file.state = Live2DDownloadFileState::Downloading;
                        file.error = None;
                    }
                    job.current_file = Some(relative_path.clone());
                },
                true,
            )
            .map_err(JobRunError::Failed)?;

        let mut response = match request.send().await {
            Ok(response) => response,
            Err(error) => {
                if control.is_cancelled() {
                    return Err(JobRunError::Cancelled);
                }
                last_error = format!("网络请求失败：{error}");
                if !sleep_cancellable(retry_delay(round), control).await {
                    return Err(JobRunError::Cancelled);
                }
                continue;
            }
        };
        let status = response.status();
        if status == StatusCode::PARTIAL_CONTENT {
            let content_range = response
                .headers()
                .get(CONTENT_RANGE)
                .and_then(|value| value.to_str().ok())
                .and_then(parse_content_range);
            let Some((start, range_total)) = content_range else {
                last_error = "续传响应缺少有效的 Content-Range".to_string();
                let _ = fs::remove_file(&part_path);
                continue;
            };
            if start != resume_from {
                last_error = "续传位置与服务器响应不一致，已重置续传".to_string();
                let _ = fs::remove_file(&part_path);
                continue;
            }
            if let Some(total) = range_total {
                if expected_total > 0 && total != expected_total {
                    last_error = "远端文件大小已变化，已重置续传".to_string();
                    let _ = fs::remove_file(&part_path);
                    continue;
                }
            }
            let effective_total = if expected_total > 0 {
                expected_total
            } else {
                range_total.unwrap_or(0)
            };
            let etag = header_string(response.headers(), ETAG);
            let last_modified = header_string(response.headers(), LAST_MODIFIED);
            manager
                .mutate_job(
                    job_id,
                    |job| {
                        if let Some(file) = job.files.get_mut(index) {
                            if file.total_bytes == 0 {
                                file.total_bytes = effective_total;
                            }
                            if etag.is_some() {
                                file.etag = etag;
                            }
                            if last_modified.is_some() {
                                file.last_modified = last_modified;
                            }
                        }
                    },
                    true,
                )
                .map_err(JobRunError::Failed)?;
            match stream_response(
                manager,
                app,
                job_id,
                index,
                control,
                &mut response,
                &part_path,
                resume_from,
                true,
            )
            .await
            {
                Ok(total_size) => {
                    if effective_total > 0 && total_size != effective_total {
                        last_error = format!(
                            "文件大小校验失败（期望 {effective_total}，实际 {total_size}）"
                        );
                        if !sleep_cancellable(retry_delay(round), control).await {
                            return Err(JobRunError::Cancelled);
                        }
                        continue;
                    }
                    let size =
                        finalize_part(completed_path, &part_path).map_err(JobRunError::Failed)?;
                    return Ok(size);
                }
                Err(StreamFailure::Cancelled) => return Err(JobRunError::Cancelled),
                Err(StreamFailure::Retryable(message)) => {
                    last_error = message;
                    if !sleep_cancellable(retry_delay(round), control).await {
                        return Err(JobRunError::Cancelled);
                    }
                    continue;
                }
            }
        } else if status == StatusCode::OK {
            let content_length = header_string(response.headers(), CONTENT_LENGTH)
                .and_then(|value| value.parse::<u64>().ok())
                .unwrap_or(0);
            let effective_total = if content_length > 0 {
                content_length
            } else {
                expected_total
            };
            let etag = header_string(response.headers(), ETAG);
            let last_modified = header_string(response.headers(), LAST_MODIFIED);
            manager
                .mutate_job(
                    job_id,
                    |job| {
                        if let Some(file) = job.files.get_mut(index) {
                            file.total_bytes = effective_total;
                            if etag.is_some() {
                                file.etag = etag;
                            }
                            if last_modified.is_some() {
                                file.last_modified = last_modified;
                            }
                        }
                    },
                    true,
                )
                .map_err(JobRunError::Failed)?;
            match stream_response(
                manager,
                app,
                job_id,
                index,
                control,
                &mut response,
                &part_path,
                0,
                false,
            )
            .await
            {
                Ok(total_size) => {
                    if effective_total > 0 && total_size != effective_total {
                        last_error = format!(
                            "文件大小校验失败（期望 {effective_total}，实际 {total_size}）"
                        );
                        if !sleep_cancellable(retry_delay(round), control).await {
                            return Err(JobRunError::Cancelled);
                        }
                        continue;
                    }
                    let size =
                        finalize_part(completed_path, &part_path).map_err(JobRunError::Failed)?;
                    return Ok(size);
                }
                Err(StreamFailure::Cancelled) => return Err(JobRunError::Cancelled),
                Err(StreamFailure::Retryable(message)) => {
                    last_error = message;
                    if !sleep_cancellable(retry_delay(round), control).await {
                        return Err(JobRunError::Cancelled);
                    }
                    continue;
                }
            }
        } else if status == StatusCode::RANGE_NOT_SATISFIABLE {
            if expected_total > 0 && part_len == expected_total {
                let size =
                    finalize_part(completed_path, &part_path).map_err(JobRunError::Failed)?;
                return Ok(size);
            }
            let _ = fs::remove_file(&part_path);
            last_error = "续传位置无效，已重置下载".to_string();
            continue;
        } else if is_transient_status(status) {
            let retry_after = header_string(response.headers(), RETRY_AFTER)
                .and_then(|value| value.trim().parse::<u64>().ok())
                .map(|seconds| seconds.min(5));
            last_error = format!("下载失败（HTTP {}）", status.as_u16());
            let wait = retry_after
                .map(Duration::from_secs)
                .unwrap_or_else(|| retry_delay(round));
            if !sleep_cancellable(wait, control).await {
                return Err(JobRunError::Cancelled);
            }
            continue;
        } else {
            last_error = format!("下载失败（HTTP {}）", status.as_u16());
            if !sleep_cancellable(retry_delay(round), control).await {
                return Err(JobRunError::Cancelled);
            }
            continue;
        }
    }
    Err(JobRunError::Failed(last_error))
}

fn is_transient_status(status: StatusCode) -> bool {
    status.is_server_error()
        || status == StatusCode::REQUEST_TIMEOUT
        || status == StatusCode::TOO_MANY_REQUESTS
}

fn retry_delay(round: usize) -> Duration {
    let millis = 500u64.saturating_mul(1u64 << round.min(3));
    Duration::from_millis(millis.min(4000))
}

async fn sleep_cancellable(duration: Duration, control: &Arc<JobControl>) -> bool {
    let mut remaining = duration;
    while !remaining.is_zero() {
        if control.is_cancelled() {
            return false;
        }
        let step = remaining.min(Duration::from_millis(100));
        sleep(step).await;
        remaining = remaining.saturating_sub(step);
    }
    !control.is_cancelled()
}

fn header_string(
    headers: &reqwest::header::HeaderMap,
    name: reqwest::header::HeaderName,
) -> Option<String> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
}

fn parse_content_range(value: &str) -> Option<(u64, Option<u64>)> {
    let rest = value.trim().strip_prefix("bytes ")?;
    let (range, total) = rest.split_once('/')?;
    let start = range.split_once('-')?.0.parse::<u64>().ok()?;
    let total = if total.trim() == "*" {
        None
    } else {
        Some(total.trim().parse::<u64>().ok()?)
    };
    Some((start, total))
}

async fn stream_response(
    manager: &Live2DDownloadManager,
    app: &AppHandle,
    job_id: &str,
    index: usize,
    control: &Arc<JobControl>,
    response: &mut reqwest::Response,
    part_path: &Path,
    starting_size: u64,
    append: bool,
) -> Result<u64, StreamFailure> {
    let mut file = if append {
        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .open(part_path)
            .map_err(|error| StreamFailure::Retryable(format!("打开续传临时文件失败：{error}")))?;
        file.set_len(starting_size)
            .map_err(|error| StreamFailure::Retryable(format!("调整续传临时文件失败：{error}")))?;
        file.seek(SeekFrom::Start(starting_size))
            .map_err(|error| StreamFailure::Retryable(format!("定位续传临时文件失败：{error}")))?;
        file
    } else {
        File::create(part_path)
            .map_err(|error| StreamFailure::Retryable(format!("创建临时文件失败：{error}")))?
    };
    let mut total = starting_size;
    let mut last_emit = Instant::now();
    loop {
        if control.is_cancelled() {
            return Err(StreamFailure::Cancelled);
        }
        let chunk = match response.chunk().await {
            Ok(Some(chunk)) => chunk,
            Ok(None) => break,
            Err(error) => {
                if control.is_cancelled() {
                    return Err(StreamFailure::Cancelled);
                }
                return Err(StreamFailure::Retryable(format!(
                    "读取下载数据流失败：{error}"
                )));
            }
        };
        if control.is_cancelled() {
            return Err(StreamFailure::Cancelled);
        }
        file.write_all(&chunk)
            .map_err(|error| StreamFailure::Retryable(format!("写入临时文件失败：{error}")))?;
        total = total.saturating_add(chunk.len() as u64);
        let _ = manager.set_file_progress(job_id, index, total);
        if last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
            if let Ok(progress) = manager.progress_snapshot(job_id) {
                emit_progress(app, &progress);
            }
            last_emit = Instant::now();
        }
    }
    file.flush()
        .map_err(|error| StreamFailure::Retryable(format!("刷新临时文件失败：{error}")))?;
    Ok(total)
}

fn finalize_part(completed_path: PathBuf, part_path: &Path) -> Result<u64, String> {
    let size = fs::metadata(part_path)
        .map_err(|error| format!("读取续传文件大小失败：{error}"))?
        .len();
    if completed_path.exists() {
        fs::remove_file(&completed_path)
            .map_err(|error| format!("替换暂存完成文件失败：{error}"))?;
    }
    fs::rename(part_path, &completed_path)
        .map_err(|error| format!("保存暂存完成文件失败：{error}"))?;
    Ok(size)
}

fn ensure_commit_parent(root: &Path, directory_segments: &[&str]) -> Result<PathBuf, String> {
    let mut current = root.to_path_buf();
    for segment in directory_segments {
        current.push(segment);
        ensure_real_directory(&current, "目标目录")?;
        let canonical_current =
            fs::canonicalize(&current).map_err(|error| format!("解析目标目录失败：{error}"))?;
        if !canonical_current.starts_with(root) {
            return Err("目标目录超出 Live2D 资源根目录，已拒绝写入".to_string());
        }
    }
    Ok(current)
}

async fn commit_job_files(
    manager: &Live2DDownloadManager,
    app: &AppHandle,
    job_id: &str,
    staging: &Path,
) -> Result<(), JobRunError> {
    let job = manager.get_job(job_id).map_err(JobRunError::Failed)?;
    let root_path = fs::canonicalize(Path::new(&job.root))
        .map_err(|error| JobRunError::Failed(format!("解析资源目录失败：{error}")))?;
    let mut committed_count = 0usize;

    for index in 0..job.files.len() {
        let latest = manager.get_job(job_id).map_err(JobRunError::Failed)?;
        let file = latest.files[index].clone();
        if file.state == Live2DDownloadFileState::Committed {
            committed_count += 1;
            continue;
        }
        if file.state != Live2DDownloadFileState::Completed {
            return Err(JobRunError::Failed(format!(
                "文件尚未下载完成，无法提交：{}",
                file.relative_path
            )));
        }
        let (completed_path, _) =
            staging_file_paths(staging, &file.relative_path).map_err(JobRunError::Failed)?;
        let meta = fs::symlink_metadata(&completed_path)
            .map_err(|error| JobRunError::Failed(format!("读取暂存文件失败：{error}")))?;
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err(JobRunError::Failed(
                "暂存文件状态异常，无法提交".to_string(),
            ));
        }
        let size = meta.len();
        if file.total_bytes > 0 && size != file.total_bytes {
            return Err(JobRunError::Failed(format!(
                "暂存文件大小校验失败：{}",
                file.relative_path
            )));
        }
        let segments = validate_relative_path(&file.relative_path).map_err(JobRunError::Failed)?;
        let mut directory_segments =
            vec![latest.source.repo_name.as_str(), latest.model_name.as_str()];
        directory_segments.extend(segments[..segments.len() - 1].iter().map(String::as_str));
        let parent =
            ensure_commit_parent(&root_path, &directory_segments).map_err(JobRunError::Failed)?;
        let target = parent.join(segments.last().unwrap());
        match fs::symlink_metadata(&target) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err(JobRunError::Failed(format!(
                        "目标文件是符号链接，已拒绝写入：{}",
                        target.display()
                    )));
                }
                if meta.is_dir() {
                    return Err(JobRunError::Failed(format!(
                        "目标路径不是文件：{}",
                        target.display()
                    )));
                }
                if !latest.overwrite {
                    return Err(JobRunError::Failed(format!(
                        "目标文件已存在，需确认覆盖：{}/{}",
                        latest.model_path, file.relative_path
                    )));
                }
                fs::remove_file(&target)
                    .map_err(|error| JobRunError::Failed(format!("覆盖目标文件失败：{error}")))?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(JobRunError::Failed(format!("检查目标文件失败：{error}"))),
        }
        fs::rename(&completed_path, &target)
            .map_err(|error| JobRunError::Failed(format!("提交目标文件失败：{error}")))?;
        let updated = manager
            .mutate_job(
                job_id,
                |job| {
                    if let Some(file) = job.files.get_mut(index) {
                        file.state = Live2DDownloadFileState::Committed;
                        file.downloaded_bytes = size;
                        file.total_bytes = if file.total_bytes == 0 {
                            size
                        } else {
                            file.total_bytes
                        };
                        file.error = None;
                    }
                },
                true,
            )
            .map_err(JobRunError::Failed)?;
        emit_job(app, &updated.snapshot());
        committed_count += 1;
    }

    if committed_count != job.files.len() {
        return Err(JobRunError::Failed("提交阶段状态不一致".to_string()));
    }
    let completed = manager
        .mutate_job(
            job_id,
            |job| {
                job.status = Live2DDownloadStatus::Completed;
                job.current_file = None;
                job.error = None;
            },
            true,
        )
        .map_err(JobRunError::Failed)?;
    let cleanup_root = PathBuf::from(&completed.root);
    let _ = cleanup_staging(&cleanup_root, job_id);
    emit_job(app, &completed.snapshot());
    emit_progress(app, &completed.progress());
    Ok(())
}

fn fail_job(
    manager: &Live2DDownloadManager,
    app: &AppHandle,
    job_id: &str,
    message: &str,
) -> Result<(), String> {
    let job = manager.mutate_job(
        job_id,
        |job| {
            job.status = Live2DDownloadStatus::Failed;
            job.current_file = None;
            job.error = Some(message.to_string());
            for file in &mut job.files {
                if file.state == Live2DDownloadFileState::Downloading {
                    file.state = Live2DDownloadFileState::Pending;
                }
            }
        },
        true,
    )?;
    emit_job(app, &job.snapshot());
    emit_progress(app, &job.progress());
    Ok(())
}

async fn resume_job_internal(
    manager: &Live2DDownloadManager,
    app: &AppHandle,
    canonical_root: &Path,
    root_text: &str,
    job_id: &str,
) -> Result<Live2DDownloadJob, String> {
    ensure_job_loaded(manager, canonical_root, root_text, job_id)?;
    let snapshot = {
        let mut jobs = manager.lock()?;
        let entry = jobs
            .get_mut(job_id)
            .ok_or_else(|| "下载任务不存在或已结束".to_string())?;
        if entry.running {
            return Ok(entry.job.snapshot());
        }
        if entry.job.status == Live2DDownloadStatus::Completed {
            return Ok(entry.job.snapshot());
        }
        if entry.job.status == Live2DDownloadStatus::Committing {
            return Err("任务正在进行提交，请稍候".to_string());
        }
        entry.job.status = Live2DDownloadStatus::Running;
        entry.job.error = None;
        entry.job.current_file = None;
        for file in &mut entry.job.files {
            if file.state == Live2DDownloadFileState::Failed
                || file.state == Live2DDownloadFileState::Downloading
            {
                file.state = Live2DDownloadFileState::Pending;
                file.error = None;
            }
        }
        reconcile_job_files(&mut entry.job, false)?;
        persist_job(&entry.job)?;
        entry.control = Arc::new(JobControl::new());
        entry.handle = None;
        entry.job.snapshot()
    };
    emit_job(app, &snapshot);
    emit_progress(app, &manager.progress_snapshot(job_id)?);
    let control = {
        let jobs = manager.lock()?;
        jobs.get(job_id)
            .map(|entry| entry.control.clone())
            .ok_or_else(|| "下载任务不存在或已结束".to_string())?
    };
    spawn_job(manager.clone(), app.clone(), job_id.to_string(), control)?;
    Ok(snapshot)
}

#[tauri::command]
pub async fn start_live2d_download_job(
    manager: State<'_, Live2DDownloadManager>,
    app: AppHandle,
    request: StartLive2DDownloadRequest,
    token: Option<String>,
    proxy: Option<String>,
) -> Result<Live2DDownloadJob, String> {
    let manager = manager.inner().clone();
    let (canonical_root, root_text) = canonicalize_root(&request.root)?;
    let source = normalize_source(&request.source)?;
    let model_name = validate_model_name(&request.model_name)?;
    let model_path = format!("{}/{}", source.repo_name, model_name);

    let existing = {
        let jobs = manager.lock()?;
        jobs.values()
            .find(|entry| {
                entry.job.root == root_text
                    && entry.job.model_path == model_path
                    && entry.job.status != Live2DDownloadStatus::Completed
            })
            .map(|entry| {
                (
                    entry.job.id.clone(),
                    entry.job.snapshot(),
                    entry.running || entry.job.status == Live2DDownloadStatus::Committing,
                )
            })
    };
    if let Some((job_id, snapshot, active)) = existing {
        if active {
            return Ok(snapshot);
        }
        return resume_job_internal(&manager, &app, &canonical_root, &root_text, &job_id).await;
    }

    let client = build_client(Duration::from_secs(30))?;
    let token = github_token(token);
    let proxy = normalize_proxy(proxy);
    let commit_sha = resolve_commit_sha(&client, &source, token.as_deref(), proxy.as_deref())
        .await?;
    let remote_files = collect_remote_files(
        &client,
        &source,
        &model_name,
        &commit_sha,
        token.as_deref(),
        proxy.as_deref(),
    )
    .await?;
    for file in &remote_files {
        validate_target_before_download(
            &canonical_root,
            &source.repo_name,
            &model_name,
            &file.relative_path,
            request.overwrite,
        )?;
    }

    let job_id = generate_job_id();
    let now = now_millis();
    let files = remote_files
        .into_iter()
        .map(|file| StoredFile {
            relative_path: file.relative_path,
            state: Live2DDownloadFileState::Pending,
            downloaded_bytes: 0,
            total_bytes: file.size,
            attempts: 0,
            error: None,
            etag: None,
            last_modified: None,
        })
        .collect::<Vec<_>>();
    let target_path = PathBuf::from(&root_text)
        .join(&source.repo_name)
        .join(&model_name)
        .to_string_lossy()
        .to_string();
    let job = StoredJob {
        id: job_id.clone(),
        version: 1,
        root: root_text.clone(),
        source,
        model_name,
        model_path,
        target_path,
        commit_sha,
        proxy,
        overwrite: request.overwrite,
        status: Live2DDownloadStatus::Running,
        current_file: None,
        error: None,
        files,
        created_at: now,
        updated_at: now,
    };
    ensure_staging_root(&canonical_root, &job_id)?;
    if let Err(error) = persist_job(&job) {
        let _ = cleanup_staging(&canonical_root, &job_id);
        return Err(error);
    }

    let duplicate = {
        let mut jobs = manager.lock()?;
        if let Some(entry) = jobs.values().find(|entry| {
            entry.job.root == root_text
                && entry.job.model_path == job.model_path
                && entry.job.status != Live2DDownloadStatus::Completed
        }) {
            Some(entry.job.clone())
        } else {
            jobs.insert(
                job_id.clone(),
                JobEntry {
                    job: job.clone(),
                    control: Arc::new(JobControl::new()),
                    running: true,
                    handle: None,
                },
            );
            None
        }
    };
    if let Some(existing) = duplicate {
        let _ = cleanup_staging(&canonical_root, &job_id);
        return Ok(existing.snapshot());
    }

    let snapshot = job.snapshot();
    emit_job(&app, &snapshot);
    let control = Arc::new(JobControl::new());
    if let Err(error) = spawn_job(manager.clone(), app, job_id.clone(), control) {
        let _ = cleanup_staging(&canonical_root, &job_id);
        let _ = manager.lock().map(|mut jobs| jobs.remove(&job_id));
        return Err(error);
    }
    Ok(snapshot)
}

#[tauri::command]
pub fn list_live2d_download_jobs(
    manager: State<'_, Live2DDownloadManager>,
    root: String,
) -> Result<Vec<Live2DDownloadJob>, String> {
    let manager = manager.inner().clone();
    let (canonical_root, root_text) = canonicalize_root(&root)?;
    load_persisted_jobs_into_manager(&manager, &canonical_root, &root_text)?;
    let jobs = manager.lock()?;
    let mut snapshots = jobs
        .values()
        .filter(|entry| entry.job.root == root_text)
        .map(|entry| entry.job.snapshot())
        .collect::<Vec<_>>();
    snapshots.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    Ok(snapshots)
}

#[tauri::command]
pub fn get_live2d_download_job(
    manager: State<'_, Live2DDownloadManager>,
    root: String,
    job_id: String,
) -> Result<Live2DDownloadJob, String> {
    let manager = manager.inner().clone();
    let (canonical_root, root_text) = canonicalize_root(&root)?;
    let job_id = validate_job_id(&job_id)?;
    ensure_job_loaded(&manager, &canonical_root, &root_text, &job_id)?;
    manager.snapshot(&job_id)
}

#[tauri::command]
pub async fn resume_live2d_download_job(
    manager: State<'_, Live2DDownloadManager>,
    app: AppHandle,
    root: String,
    job_id: String,
) -> Result<Live2DDownloadJob, String> {
    let manager = manager.inner().clone();
    let (canonical_root, root_text) = canonicalize_root(&root)?;
    let job_id = validate_job_id(&job_id)?;
    resume_job_internal(&manager, &app, &canonical_root, &root_text, &job_id).await
}

#[tauri::command]
pub async fn cancel_live2d_download_job(
    manager: State<'_, Live2DDownloadManager>,
    app: AppHandle,
    root: String,
    job_id: String,
) -> Result<(), String> {
    let manager = manager.inner().clone();
    let (canonical_root, root_text) = canonicalize_root(&root)?;
    let job_id = validate_job_id(&job_id)?;
    ensure_job_loaded(&manager, &canonical_root, &root_text, &job_id)?;

    let (running, handle) = {
        let mut jobs = manager.lock()?;
        let entry = jobs
            .get_mut(&job_id)
            .ok_or_else(|| "下载任务不存在或已结束".to_string())?;
        if entry.job.status == Live2DDownloadStatus::Completed {
            return Ok(());
        }
        if entry.job.status == Live2DDownloadStatus::Committing && entry.running {
            return Err("任务正在提交文件，暂时无法取消".to_string());
        }
        entry.control.cancel();
        let running = entry.running;
        let handle = entry.handle.take();
        (running, handle)
    };
    if running {
        if let Some(handle) = handle {
            handle.abort();
            let _ = handle.await;
        }
    }
    cleanup_staging(&canonical_root, &job_id)?;
    {
        let mut jobs = manager.lock()?;
        jobs.remove(&job_id);
    }
    emit_removed(&app, &job_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_content_range_headers() {
        assert_eq!(
            parse_content_range("bytes 100-199/1000"),
            Some((100, Some(1000)))
        );
        assert_eq!(parse_content_range("bytes 0-9/*"), Some((0, None)));
        assert_eq!(parse_content_range("invalid"), None);
    }

    #[test]
    fn strips_invalid_job_ids() {
        assert!(validate_job_id("live2d-123-456-0").is_ok());
        assert!(validate_job_id("../escape").is_err());
    }
}
