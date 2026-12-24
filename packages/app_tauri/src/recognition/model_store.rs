//! 模型资源管理：安装状态机、下载、进度事件、版本切换/删除与资源目录切换。
//!
//! 目录布局与对比复用见 `storage`，版本列表与缓存见 `releases`。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use reqwest::Client;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

use crate::github_proxy::{apply as apply_github_proxy, normalize_proxy};
use crate::recognition::config::{
    is_valid_version_name, manifest_url, version_manifest_url, MANIFEST_FILE_NAME,
    RECOGNITION_DIR_NAME,
};
use crate::recognition::engine::RecognitionEngine;
use crate::recognition::releases;
use crate::recognition::runtime_config;
use crate::recognition::storage;
use crate::recognition::types::{
    ModelManifest, ModelManifestFile, RecognitionInstalledVersion, RecognitionModelEvent,
    RecognitionModelStatus, RecognitionRuntimeConfig, RecognitionRuntimeConfigState,
    RecognitionVersionList,
};

/// 安装进度事件名
pub const MODEL_EVENT_NAME: &str = "recognition-model-install";
const STATE_NOT_INSTALLED: &str = "notInstalled";
const STATE_DOWNLOADING: &str = "downloading";
const STATE_VERIFYING: &str = "verifying";
const STATE_IMPORTING: &str = "importing";
const STATE_READY: &str = "ready";
const STATE_FAILED: &str = "failed";
/// 内部空闲态：状态以磁盘上的当前版本为准
const STATE_IDLE: &str = "idle";
const CANCELLED_MESSAGE: &str = "已取消模型下载";
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(200);
/// 单文件下载最多尝试次数（国内网络不稳定时自动重试一次）
const DOWNLOAD_ATTEMPTS: usize = 2;

#[derive(Clone)]
struct InstallState {
    state: String,
    /// 进行中的安装/切换目标版本
    version: Option<String>,
    current_file: Option<String>,
    downloaded_bytes: u64,
    total_bytes: u64,
    files_completed: usize,
    files_total: usize,
    error: Option<String>,
}

impl Default for InstallState {
    fn default() -> Self {
        Self {
            state: STATE_IDLE.to_string(),
            version: None,
            current_file: None,
            downloaded_bytes: 0,
            total_bytes: 0,
            files_completed: 0,
            files_total: 0,
            error: None,
        }
    }
}

impl InstallState {
    fn event(&self) -> RecognitionModelEvent {
        RecognitionModelEvent {
            state: self.state.clone(),
            version: self.version.clone(),
            current_file: self.current_file.clone(),
            downloaded_bytes: self.downloaded_bytes,
            total_bytes: self.total_bytes,
            files_completed: self.files_completed,
            files_total: self.files_total,
            error: self.error.clone(),
        }
    }
}

struct Inner {
    install: InstallState,
    cancel: Option<Arc<AtomicBool>>,
    engine: Option<Arc<Mutex<RecognitionEngine>>>,
    /// 用户配置的资源根目录（None 表示使用默认 `app_local_data_dir()/recognition`）
    resource_root: Option<String>,
}

/// 模型管理器（Tauri managed state）：安装状态、资源根目录、取消令牌与推理引擎缓存
pub struct RecognitionManager {
    inner: Mutex<Inner>,
    /// 串行化引擎首次加载，避免并发重复加载大模型，同时不阻塞状态查询
    engine_load: Mutex<()>,
}

impl RecognitionManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner {
                install: InstallState::default(),
                cancel: None,
                engine: None,
                resource_root: None,
            }),
            engine_load: Mutex::new(()),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        match self.inner.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        }
    }

    /// 清空已加载的推理引擎（安装、切换、删除模型或资源目录变化后调用）
    ///
    /// 先取出缓存再释放：等待所有已取到引擎句柄的识别任务结束（强引用只剩当前 1 个），
    /// 确保模型文件句柄关闭，否则 Windows 下改名/删除 `current/` 目录会因文件被占用而“拒绝访问”。
    pub fn invalidate_engine(&self) {
        let engine = {
            let mut inner = self.lock();
            inner.engine.take()
        };
        if let Some(engine) = engine {
            let deadline = Instant::now() + Duration::from_secs(30);
            while Arc::strong_count(&engine) > 1 && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(50));
            }
            drop(engine);
        }
    }

    /// 是否有模型安装/切换任务进行中
    pub fn is_installing(&self) -> bool {
        let inner = self.lock();
        matches!(
            inner.install.state.as_str(),
            STATE_DOWNLOADING | STATE_VERIFYING | STATE_IMPORTING
        )
    }

    /// 开始安装任务；返回取消令牌。已有任务进行中时报错
    fn begin_install(&self) -> Result<Arc<AtomicBool>, String> {
        let mut inner = self.lock();
        if matches!(
            inner.install.state.as_str(),
            STATE_DOWNLOADING | STATE_VERIFYING | STATE_IMPORTING
        ) {
            return Err("模型下载或切换任务正在进行中，请等待完成或先取消".to_string());
        }
        let cancel = Arc::new(AtomicBool::new(false));
        inner.cancel = Some(cancel.clone());
        inner.install = InstallState {
            state: STATE_DOWNLOADING.to_string(),
            error: None,
            ..InstallState::default()
        };
        Ok(cancel)
    }

    /// 请求取消当前安装任务
    pub fn request_cancel(&self) {
        if let Some(cancel) = self.lock().cancel.clone() {
            cancel.store(true, Ordering::SeqCst);
        }
    }

    /// 当前生效的资源根目录（设置项覆盖优先，否则默认应用本地数据目录）
    pub fn resource_root(&self, app: &AppHandle) -> Result<PathBuf, String> {
        let override_root = self.lock().resource_root.clone();
        match override_root {
            Some(root) if !root.trim().is_empty() => Ok(PathBuf::from(root)),
            _ => default_resource_root(app),
        }
    }

    /// 切换资源根目录：安装中拒绝；空值回退默认；清空引擎缓存与安装状态
    pub fn set_resource_root(&self, root: Option<String>) -> Result<(), String> {
        if self.is_installing() {
            return Err("模型下载或切换任务正在进行中，请等待完成或先取消".to_string());
        }
        let normalized = root
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        self.invalidate_engine();
        let mut inner = self.lock();
        inner.resource_root = normalized;
        inner.cancel = None;
        inner.install = InstallState::default();
        Ok(())
    }

    fn set_stage(
        &self,
        state: &str,
        version: Option<String>,
        total_bytes: u64,
        files_total: usize,
    ) -> RecognitionModelEvent {
        let mut inner = self.lock();
        inner.install.state = state.to_string();
        inner.install.version = version;
        inner.install.total_bytes = total_bytes;
        inner.install.files_total = files_total;
        inner.install.error = None;
        inner.install.event()
    }

    fn update_progress(
        &self,
        current_file: Option<String>,
        downloaded_bytes: u64,
        files_completed: usize,
    ) -> RecognitionModelEvent {
        let mut inner = self.lock();
        inner.install.current_file = current_file;
        inner.install.downloaded_bytes = downloaded_bytes;
        inner.install.files_completed = files_completed;
        inner.install.event()
    }

    fn finish_idle(&self) {
        let mut inner = self.lock();
        inner.cancel = None;
        inner.install = InstallState::default();
    }

    fn set_failed(&self, error: &str) {
        let mut inner = self.lock();
        inner.cancel = None;
        inner.install.state = STATE_FAILED.to_string();
        inner.install.error = Some(error.to_string());
    }

    /// 查询模型状态（进行中的任务返回实时进度；否则以磁盘上的 `current/` 与版本目录为准）
    pub fn status(&self, app: &AppHandle) -> RecognitionModelStatus {
        let current_manifest_url = manifest_url();
        let root = self.resource_root(app).ok();
        let mut status = match root.as_deref() {
            Some(root_path) => status_from_disk(root_path, &current_manifest_url),
            None => empty_status(&current_manifest_url, String::new()),
        };
        let inner = self.lock();
        let state = inner.install.state.clone();
        let busy = matches!(
            state.as_str(),
            STATE_DOWNLOADING | STATE_VERIFYING | STATE_IMPORTING | STATE_FAILED
        );
        if busy {
            status.state = state;
            status.error = inner.install.error.clone();
            status.target_version = inner.install.version.clone();
            status.current_file = inner.install.current_file.clone();
            status.total_bytes = inner.install.total_bytes;
            status.downloaded_bytes = inner.install.downloaded_bytes;
            status.files_completed = inner.install.files_completed;
            status.files_total = inner.install.files_total;
            status.manifest_url = current_manifest_url;
            return status;
        }
        status
    }

    /// 获取或惰性加载推理引擎（固定从资源根目录的 `current/` 加载；串行访问由调用方加锁保证）
    pub fn engine(&self, app: &AppHandle) -> Result<Arc<Mutex<RecognitionEngine>>, String> {
        // 安装/切换期间不加载旧模型，避免重新占用即将被替换的 current 目录
        if self.is_installing() {
            return Err("模型正在下载或切换版本，请稍后再试".to_string());
        }
        if let Some(engine) = self.lock().engine.clone() {
            return Ok(engine);
        }
        // 串行化首次加载；加载期间不持有 inner 锁，避免状态查询等命令被长时间阻塞
        let _load_guard = match self.engine_load.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        if let Some(engine) = self.lock().engine.clone() {
            return Ok(engine);
        }
        let root = self.resource_root(app)?;
        let current = storage::current_dir(&root);
        if !current.join(MANIFEST_FILE_NAME).is_file() {
            return Err("尚未安装角色识别模型资源，请先下载模型".to_string());
        }
        let runtime = runtime_config::effective_config(&root);
        let engine = Arc::new(Mutex::new(RecognitionEngine::load_with_config(
            &current, runtime,
        )?));
        self.lock().engine = Some(engine.clone());
        Ok(engine)
    }
}

/// 默认资源根目录：`app_local_data_dir()/recognition`（不存在时自动创建）
pub fn default_resource_root(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("获取应用数据目录失败：{e}"))?;
    let root = base.join(RECOGNITION_DIR_NAME);
    fs::create_dir_all(&root).map_err(|e| format!("创建角色识别资源目录失败：{e}"))?;
    Ok(root)
}

/// 切换资源根目录（设置项 `recognition.resourcePath` 变化时调用）
pub fn set_resource_root(app: &AppHandle, manager: &RecognitionManager, root_input: &str) -> Result<(), String> {
    if manager.is_installing() {
        return Err("模型下载或切换任务正在进行中，请等待完成或先取消".to_string());
    }
    let trimmed = root_input.trim();
    let root_path = if trimmed.is_empty() {
        default_resource_root(app)?
    } else {
        let path = PathBuf::from(trimmed);
        fs::create_dir_all(&path).map_err(|e| format!("创建角色识别资源目录失败：{e}"))?;
        path
    };
    manager.set_resource_root(Some(root_path.to_string_lossy().to_string()))?;
    log::info!("[recognition] 资源根目录已切换：{}", root_path.display());
    Ok(())
}

/// 发射安装进度事件（失败不视为命令失败）
pub fn emit_event(app: &AppHandle, event: &RecognitionModelEvent) {
    let _ = app.emit(MODEL_EVENT_NAME, event.clone());
}

/// 用磁盘状态构造一个已结算事件（ready / notInstalled / failed）
fn emit_settled(app: &AppHandle, manager: &RecognitionManager) {
    let status = manager.status(app);
    let event = RecognitionModelEvent {
        state: status.state,
        version: status.target_version.or(status.version),
        current_file: None,
        downloaded_bytes: status.downloaded_bytes,
        total_bytes: status.total_bytes,
        files_completed: status.files_completed,
        files_total: status.files_total,
        error: status.error,
    };
    emit_event(app, &event);
}

fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn empty_status(manifest_url: &str, resource_root: String) -> RecognitionModelStatus {
    RecognitionModelStatus {
        state: STATE_NOT_INSTALLED.to_string(),
        installed: false,
        version: None,
        target_version: None,
        resource_root,
        model_dir: None,
        current_file: None,
        downloaded_bytes: 0,
        total_bytes: 0,
        files_completed: 0,
        files_total: 0,
        error: None,
        manifest_url: manifest_url.to_string(),
        installed_files: Vec::new(),
        installed_versions: Vec::new(),
    }
}

fn status_from_disk(root: &Path, current_manifest_url: &str) -> RecognitionModelStatus {
    let root_string = root.to_string_lossy().to_string();
    let installed_versions: Vec<RecognitionInstalledVersion> = storage::list_local_versions(root);
    let current = storage::current_dir(root);
    let Some(manifest) = storage::current_manifest(root) else {
        let mut status = empty_status(current_manifest_url, root_string);
        status.installed_versions = installed_versions;
        return status;
    };
    let (installed_files, all_present) = storage::status_files(&current, &manifest);
    let total = manifest.declared_total_bytes();
    let count = manifest.files.len();
    if all_present {
        RecognitionModelStatus {
            state: STATE_READY.to_string(),
            installed: true,
            version: Some(manifest.version),
            target_version: None,
            resource_root: root_string,
            model_dir: Some(current.to_string_lossy().to_string()),
            current_file: None,
            downloaded_bytes: total,
            total_bytes: total,
            files_completed: count,
            files_total: count,
            error: None,
            manifest_url: current_manifest_url.to_string(),
            installed_files,
            installed_versions,
        }
    } else {
        RecognitionModelStatus {
            state: STATE_NOT_INSTALLED.to_string(),
            installed: false,
            version: Some(manifest.version),
            target_version: None,
            resource_root: root_string,
            model_dir: None,
            current_file: None,
            downloaded_bytes: 0,
            total_bytes: total,
            files_completed: 0,
            files_total: count,
            error: None,
            manifest_url: current_manifest_url.to_string(),
            installed_files,
            installed_versions,
        }
    }
}

fn build_client() -> Result<Client, String> {
    Client::builder()
        .user_agent("re1999-archive-recognition/1.0")
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("创建下载客户端失败：{e}"))
}

async fn file_matches_async(path: &Path, file: &ModelManifestFile) -> bool {
    let metadata = match tokio::fs::metadata(path).await {
        Ok(metadata) => metadata,
        Err(_) => return false,
    };
    if !metadata.is_file() || metadata.len() != file.bytes {
        return false;
    }
    let owned = path.to_path_buf();
    let expected = file.sha256.clone();
    match tokio::task::spawn_blocking(move || storage::sha256_file_blocking(&owned)).await {
        Ok(Ok(actual)) => actual.eq_ignore_ascii_case(&expected),
        _ => false,
    }
}

/// 统一结算安装任务：取消视为正常结束；成功清空引擎缓存；失败记录错误
async fn settle_install_result(
    app: &AppHandle,
    manager: &RecognitionManager,
    result: Result<(), String>,
    cancel: &AtomicBool,
) -> Result<RecognitionModelStatus, String> {
    if result.is_err() && cancel.load(Ordering::SeqCst) {
        manager.finish_idle();
        emit_settled(app, manager);
        return Ok(manager.status(app));
    }
    match result {
        Ok(()) => {
            manager.invalidate_engine();
            manager.finish_idle();
            emit_settled(app, manager);
            Ok(manager.status(app))
        }
        Err(message) => {
            manager.set_failed(&message);
            emit_settled(app, manager);
            Err(message)
        }
    }
}

/// 识别页首次使用 / 失败重试：只请求一次最新清单（环境变量可覆盖），再走统一安装流程
pub async fn install_from_remote(
    app: AppHandle,
    manager: &RecognitionManager,
    proxy: Option<String>,
) -> Result<RecognitionModelStatus, String> {
    let proxy = normalize_proxy(proxy);
    let cancel = manager.begin_install()?;
    let result = do_install_remote(&app, manager, &cancel, proxy.as_deref()).await;
    settle_install_result(&app, manager, result, &cancel).await
}

async fn do_install_remote(
    app: &AppHandle,
    manager: &RecognitionManager,
    cancel: &AtomicBool,
    proxy: Option<&str>,
) -> Result<(), String> {
    let url = manifest_url();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(
            "未配置模型下载地址：请设置环境变量 RE1999_RECOGNITION_MANIFEST_URL 或替换默认地址"
                .to_string(),
        );
    }
    let client = build_client()?;
    let (manifest, manifest_raw) = fetch_manifest(&client, &url, None, proxy).await?;
    let _ = manifest_raw;
    if cancel.load(Ordering::SeqCst) {
        return Err(CANCELLED_MESSAGE.to_string());
    }
    let root = manager.resource_root(app)?;
    do_install_manifest(app, manager, cancel, &url, manifest, &root, proxy).await
}

/// 获取并解析、校验清单
async fn fetch_manifest(
    client: &Client,
    url: &str,
    version_label: Option<&str>,
    proxy: Option<&str>,
) -> Result<(ModelManifest, String), String> {
    let context = match version_label {
        Some(version) => format!("版本 {version} 的模型清单"),
        None => "模型包清单".to_string(),
    };
    let request_url = apply_github_proxy(url, proxy);
    let response = client
        .get(&request_url)
        .send()
        .await
        .map_err(|e| format!("获取{context}失败：{e}"))?;
    if !response.status().is_success() {
        return Err(format!("获取{context}失败：HTTP {}", response.status()));
    }
    let raw = response
        .text()
        .await
        .map_err(|e| format!("读取{context}失败：{e}"))?;
    let manifest: ModelManifest = serde_json::from_str(&raw)
        .map_err(|e| storage::describe_manifest_parse_error(&raw, &e))?;
    storage::validate_manifest(&manifest)?;
    Ok((manifest, raw))
}

/// 切换或更新到指定版本：
/// - 当前已是该版本且文件完整：0 请求直接返回
/// - 本地 `{version}/` 完整：离线切换，0 网络请求
/// - 否则只请求该版本清单一次，逐文件对比本地（current 与各版本目录）复用，仅下载缺失/变化文件
pub async fn apply_version(
    app: AppHandle,
    manager: &RecognitionManager,
    version: &str,
    proxy: Option<String>,
) -> Result<RecognitionModelStatus, String> {
    let version = version.trim().to_string();
    if !is_valid_version_name(&version) {
        return Err(format!("模型版本号不合法：{version}"));
    }
    let root = manager.resource_root(&app)?;

    // 当前已是目标版本且文件大小完整：直接返回状态
    let current = storage::current_dir(&root);
    if let Some(manifest) = storage::current_manifest(&root) {
        if manifest.version == version {
            let (_, all_present) = storage::status_files(&current, &manifest);
            if all_present {
                log::info!("[recognition] 当前已是版本 {version}，无需切换");
                return Ok(manager.status(&app));
            }
        }
    }

    let proxy = normalize_proxy(proxy);
    let cancel = manager.begin_install()?;
    let result = do_apply_version(&app, manager, &cancel, &version, &root, proxy.as_deref()).await;
    settle_install_result(&app, manager, result, &cancel).await
}

async fn do_apply_version(
    app: &AppHandle,
    manager: &RecognitionManager,
    cancel: &AtomicBool,
    version: &str,
    root: &Path,
    proxy: Option<&str>,
) -> Result<(), String> {
    // 1. 本地已安装版本：完整校验后直接本地切换，不发网络请求
    let target_dir = storage::version_dir(root, version);
    if target_dir.is_dir() {
        let dir_for_check = target_dir.clone();
        let version_owned = version.to_string();
        let local_manifest = tokio::task::spawn_blocking(move || -> Option<ModelManifest> {
            let manifest = storage::read_manifest_from_dir(&dir_for_check).ok()?;
            if manifest.version != version_owned {
                return None;
            }
            if storage::verify_version_dir(&dir_for_check, &manifest) {
                Some(manifest)
            } else {
                None
            }
        })
        .await
        .map_err(|e| format!("校验本地模型版本失败：{e}"))?;

        if let Some(manifest) = local_manifest {
            if cancel.load(Ordering::SeqCst) {
                return Err(CANCELLED_MESSAGE.to_string());
            }
            let total_bytes = manifest.declared_total_bytes();
            let files_total = manifest.files.len();
            let importing = manager.set_stage(
                STATE_IMPORTING,
                Some(version.to_string()),
                total_bytes,
                files_total,
            );
            emit_event(app, &importing);
            let started = Instant::now();
            // 先释放引擎缓存并等待进行中的识别结束，关闭 current 下模型文件句柄后再改名
            manager.invalidate_engine();
            let root_owned = root.to_path_buf();
            let version_owned = version.to_string();
            tokio::task::spawn_blocking(move || storage::switch_local_version(&root_owned, &version_owned))
                .await
                .map_err(|e| format!("切换模型版本任务失败：{e}"))??;
            log::info!(
                "[recognition] 已离线切换到本地版本 {version}（{:.2}s）",
                started.elapsed().as_secs_f32()
            );
            return Ok(());
        }

        // 本地目录不完整/已损坏：清理后重新获取清单下载
        log::warn!("[recognition] 本地版本 {version} 校验失败，将重新获取清单");
        let root_owned = root.to_path_buf();
        let version_owned = version.to_string();
        tokio::task::spawn_blocking(move || storage::remove_version_dir(&root_owned, &version_owned))
            .await
            .map_err(|e| format!("清理损坏版本目录失败：{e}"))??;
    }

    if cancel.load(Ordering::SeqCst) {
        return Err(CANCELLED_MESSAGE.to_string());
    }
    // 2. 仅请求该版本的清单一次
    let manifest_url = version_manifest_url(version);
    log::info!("[recognition] 请求版本 {version} 清单：{manifest_url}");
    let client = build_client()?;
    let (manifest, _) = fetch_manifest(&client, &manifest_url, Some(version), proxy).await?;
    if manifest.version != version {
        return Err(format!(
            "版本 {version} 的清单版本号不一致（{}）",
            manifest.version
        ));
    }
    do_install_manifest(app, manager, cancel, &manifest_url, manifest, root, proxy).await
}

/// 按清单安装模型：逐文件复用暂存/本地文件，仅下载缺失或变化的文件，最后提升为 `current/`
async fn do_install_manifest(
    app: &AppHandle,
    manager: &RecognitionManager,
    cancel: &AtomicBool,
    manifest_base_url: &str,
    manifest: ModelManifest,
    root: &Path,
    proxy: Option<&str>,
) -> Result<(), String> {
    let version = manifest.version.clone();
    if !is_valid_version_name(&version) {
        return Err("模型包版本号不合法".to_string());
    }
    let staging_dir = storage::staging_dir(root, &version);
    let total_bytes = manifest.declared_total_bytes();
    let files_total = manifest.files.len();

    let downloading = manager.set_stage(
        STATE_DOWNLOADING,
        Some(version.clone()),
        total_bytes,
        files_total,
    );
    emit_event(app, &downloading);
    tokio::fs::create_dir_all(&staging_dir)
        .await
        .map_err(|e| format!("创建模型暂存目录失败：{e}"))?;
    let manifest_json = serde_json::to_string_pretty(&manifest)
        .map_err(|e| format!("序列化模型包清单失败：{e}"))?;
    tokio::fs::write(staging_dir.join(MANIFEST_FILE_NAME), manifest_json)
        .await
        .map_err(|e| format!("写入模型包清单失败：{e}"))?;

    let client = build_client()?;
    let mut completed_bytes: u64 = 0;
    let mut last_emit = Instant::now();
    for (index, file) in manifest.files.iter().enumerate() {
        if cancel.load(Ordering::SeqCst) {
            return Err(CANCELLED_MESSAGE.to_string());
        }
        let progress = manager.update_progress(
            Some(format!("{}（{}/{}）", file.path, index + 1, files_total)),
            completed_bytes,
            index,
        );
        emit_event(app, &progress);

        let staging_path = staging_dir.join(&file.path);
        if let Some(parent) = staging_path.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| format!("创建模型暂存目录失败：{e}"))?;
        }

        // 1. 暂存文件已校验：直接复用
        if file_matches_async(&staging_path, file).await {
            log::info!("[recognition] 复用暂存文件：{}", file.path);
        } else {
            // 2. 在 current/ 与其他版本目录中查找同样内容的文件，命中则硬链接/复制，不下载
            let root_owned = root.to_path_buf();
            let file_owned = file.clone();
            let version_owned = version.clone();
            let reusable = tokio::task::spawn_blocking(move || {
                storage::find_reusable_file(&root_owned, &file_owned, Some(&version_owned))
            })
            .await
            .map_err(|e| format!("查找可复用模型文件失败：{e}"))?;

            if let Some(source) = reusable {
                let dst = staging_path.clone();
                let source_display = source.display().to_string();
                tokio::task::spawn_blocking(move || storage::link_or_copy(&source, &dst))
                    .await
                    .map_err(|e| format!("复用本地模型文件失败：{e}"))??;
                log::info!("[recognition] 复用本地文件：{} <- {source_display}", file.path);
            } else {
                let _ = tokio::fs::remove_file(&staging_path).await;
                let file_url = storage::resolve_file_url(manifest_base_url, &file.url);
                let file_url = apply_github_proxy(&file_url, proxy);
                download_with_retry(
                    &client,
                    &file_url,
                    file,
                    &staging_path,
                    cancel,
                    app,
                    manager,
                    completed_bytes,
                    index,
                    &mut last_emit,
                )
                .await?;
            }
        }

        completed_bytes += file.bytes;
        let progress =
            manager.update_progress(Some(file.path.clone()), completed_bytes, index + 1);
        emit_event(app, &progress);
    }

    if cancel.load(Ordering::SeqCst) {
        return Err(CANCELLED_MESSAGE.to_string());
    }
    let verifying = manager.set_stage(
        STATE_VERIFYING,
        Some(version.clone()),
        total_bytes,
        files_total,
    );
    emit_event(app, &verifying);
    for file in &manifest.files {
        let staging_path = staging_dir.join(&file.path);
        let metadata = tokio::fs::metadata(&staging_path)
            .await
            .map_err(|e| format!("校验模型包失败：缺少 {}（{e}）", file.path))?;
        if metadata.len() != file.bytes {
            return Err(format!("校验模型包失败：{} 大小不一致", file.path));
        }
    }

    if cancel.load(Ordering::SeqCst) {
        return Err(CANCELLED_MESSAGE.to_string());
    }
    let importing = manager.set_stage(
        STATE_IMPORTING,
        Some(version.clone()),
        total_bytes,
        files_total,
    );
    emit_event(app, &importing);
    let started = Instant::now();
    // 先释放引擎缓存并等待进行中的识别结束，关闭 current 下模型文件句柄后再替换目录，
    // 否则 Windows 下改名/替换 current 会报“拒绝访问”（os error 5）
    manager.invalidate_engine();
    let root_owned = root.to_path_buf();
    let staging_owned = staging_dir.clone();
    let version_owned = version.clone();
    let old_version = tokio::task::spawn_blocking(move || {
        storage::promote_staging(&root_owned, &staging_owned, &version_owned)
    })
    .await
    .map_err(|e| format!("写入模型版本目录任务失败：{e}"))??;
    log::info!(
        "[recognition] 模型版本 {version} 已启用（{:.2}s，旧版本目录：{}）",
        started.elapsed().as_secs_f32(),
        old_version.as_deref().unwrap_or("无")
    );
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn download_with_retry(
    client: &Client,
    url: &str,
    file: &ModelManifestFile,
    dest: &Path,
    cancel: &AtomicBool,
    app: &AppHandle,
    manager: &RecognitionManager,
    completed_bytes: u64,
    file_index: usize,
    last_emit: &mut Instant,
) -> Result<(), String> {
    let mut attempt = 1usize;
    loop {
        match download_file(
            client,
            url,
            file,
            dest,
            cancel,
            app,
            manager,
            completed_bytes,
            file_index,
            last_emit,
        )
        .await
        {
            Ok(()) => return Ok(()),
            Err(error) => {
                if cancel.load(Ordering::SeqCst) || attempt >= DOWNLOAD_ATTEMPTS {
                    return Err(error);
                }
                log::warn!(
                    "[recognition] 下载 {} 失败（第 {attempt} 次）：{error}，准备重试",
                    file.path
                );
                let _ = tokio::fs::remove_file(dest).await;
                attempt += 1;
                tokio::time::sleep(Duration::from_millis(800)).await;
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn download_file(
    client: &Client,
    url: &str,
    file: &ModelManifestFile,
    dest: &Path,
    cancel: &AtomicBool,
    app: &AppHandle,
    manager: &RecognitionManager,
    completed_bytes: u64,
    file_index: usize,
    last_emit: &mut Instant,
) -> Result<(), String> {
    log::info!("[recognition] 开始下载：{}", file.path);
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("下载 {} 失败：{e}", file.path))?;
    if !response.status().is_success() {
        return Err(format!(
            "下载 {} 失败：HTTP {}",
            file.path,
            response.status()
        ));
    }
    let mut output = tokio::fs::File::create(dest)
        .await
        .map_err(|e| format!("创建临时文件失败：{e}"))?;
    let mut hasher = Sha256::new();
    let mut received: u64 = 0;
    loop {
        let chunk = response
            .chunk()
            .await
            .map_err(|e| format!("下载 {} 中断：{e}", file.path))?;
        let Some(bytes) = chunk else {
            break;
        };
        if cancel.load(Ordering::SeqCst) {
            drop(output);
            let _ = tokio::fs::remove_file(dest).await;
            return Err(CANCELLED_MESSAGE.to_string());
        }
        output
            .write_all(&bytes)
            .await
            .map_err(|e| format!("写入临时文件失败：{e}"))?;
        hasher.update(&bytes);
        received += bytes.len() as u64;
        if received > file.bytes {
            drop(output);
            let _ = tokio::fs::remove_file(dest).await;
            return Err(format!(
                "下载 {} 失败：文件大小超过清单声明",
                file.path
            ));
        }
        if last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
            *last_emit = Instant::now();
            let progress = manager.update_progress(
                Some(file.path.clone()),
                completed_bytes + received,
                file_index,
            );
            emit_event(app, &progress);
        }
    }
    let _ = output.flush().await;
    drop(output);
    if received != file.bytes {
        let _ = tokio::fs::remove_file(dest).await;
        return Err(format!(
            "下载 {} 失败：大小不一致（期望 {}，实际 {}）",
            file.path, file.bytes, received
        ));
    }
    let actual = storage::hex_encode(&hasher.finalize());
    if !actual.eq_ignore_ascii_case(&file.sha256) {
        let _ = tokio::fs::remove_file(dest).await;
        return Err(format!("下载 {} 失败：SHA256 校验不匹配", file.path));
    }
    log::info!(
        "[recognition] 下载并校验完成：{}（{} 字节）",
        file.path,
        received
    );
    Ok(())
}

/// 读取运行时配置弹窗状态（共享开关、共享配置与各版本有效配置）
pub async fn get_runtime_configs(
    app: &AppHandle,
    manager: &RecognitionManager,
) -> Result<RecognitionRuntimeConfigState, String> {
    let root = manager.resource_root(app)?;
    fs::create_dir_all(&root).map_err(|e| format!("创建角色识别资源目录失败：{e}"))?;
    tokio::task::spawn_blocking(move || Ok(runtime_config::collect_state(&root)))
        .await
        .map_err(|e| format!("读取运行时配置任务异常：{e}"))?
}

/// 切换所有版本共用配置开关；关闭共用时为缺失独立配置的版本复制共享配置
pub async fn set_runtime_config_shared(
    app: &AppHandle,
    manager: &RecognitionManager,
    shared: bool,
) -> Result<RecognitionRuntimeConfigState, String> {
    if manager.is_installing() {
        return Err("模型下载或切换任务正在进行中，请等待完成或先取消".to_string());
    }
    let root = manager.resource_root(app)?;
    let root_for_write = root.clone();
    tokio::task::spawn_blocking(move || runtime_config::set_shared(&root_for_write, shared))
        .await
        .map_err(|e| format!("保存运行时配置共用设置任务异常：{e}"))??;
    // 配置作用域变化后重建引擎缓存，确保后续识别读取最新配置
    manager.invalidate_engine();
    tokio::task::spawn_blocking(move || Ok(runtime_config::collect_state(&root)))
        .await
        .map_err(|e| format!("读取运行时配置任务异常：{e}"))?
}

/// 保存运行时配置：共用模式下保存共享配置，非共用模式下按版本保存独立配置
pub async fn save_runtime_config(
    app: &AppHandle,
    manager: &RecognitionManager,
    version: Option<String>,
    config: RecognitionRuntimeConfig,
) -> Result<RecognitionRuntimeConfigState, String> {
    if manager.is_installing() {
        return Err("模型下载或切换任务正在进行中，请等待完成或先取消".to_string());
    }
    config.validate()?;
    let root = manager.resource_root(app)?;
    let root_for_write = root.clone();
    let version_for_log = version.clone();
    let config_for_log = config.clone();
    tokio::task::spawn_blocking(move || {
        runtime_config::save_config(&root_for_write, version.as_deref(), &config)
    })
    .await
    .map_err(|e| format!("保存运行时配置任务异常：{e}"))??;
    manager.invalidate_engine();
    log::info!(
        "[recognition] 运行时配置已保存并失效引擎缓存：版本={} 线程={} TopK={} 阈值={:?}",
        version_for_log.as_deref().unwrap_or("shared"),
        config_for_log.intra_threads,
        config_for_log.top_k,
        config_for_log.threshold
    );
    tokio::task::spawn_blocking(move || Ok(runtime_config::collect_state(&root)))
        .await
        .map_err(|e| format!("读取运行时配置任务异常：{e}"))?
}

/// 读取版本列表（缓存与合并本地状态见 `releases`）
pub async fn list_versions(
    app: &AppHandle,
    manager: &RecognitionManager,
    refresh: bool,
    token: Option<String>,
    proxy: Option<String>,
) -> Result<RecognitionVersionList, String> {
    let root = manager.resource_root(app)?;
    fs::create_dir_all(&root).map_err(|e| format!("创建角色识别资源目录失败：{e}"))?;
    releases::list_versions(&root, refresh, token, proxy).await
}

/// 删除本地已安装版本（支持删除当前生效版本：移除 `current/` 后变为未安装状态）
///
/// 识别模型文件被其他版本硬链接共享时，删除只会释放该版本的向量文件；
/// 是否为“最后一个使用该模型的版本”由 `list_local_versions` 的 `model_shared` 标记提供给前端确认。
pub async fn remove_version(
    app: &AppHandle,
    manager: &RecognitionManager,
    version: &str,
) -> Result<RecognitionModelStatus, String> {
    if manager.is_installing() {
        return Err("模型下载或切换任务正在进行中，请等待完成或先取消".to_string());
    }
    let version = version.trim().to_string();
    if !is_valid_version_name(&version) {
        return Err(format!("模型版本号不合法：{version}"));
    }
    let root = manager.resource_root(app)?;
    let is_active =
        storage::current_manifest(&root).map(|manifest| manifest.version).as_deref()
            == Some(version.as_str());
    if is_active {
        // 关闭引擎会话，确保 current/ 下模型文件句柄释放
        manager.invalidate_engine();
    }
    let root_owned = root.clone();
    let version_owned = version.clone();
    let removed_active = tokio::task::spawn_blocking(move || {
        storage::remove_local_version(&root_owned, &version_owned)
    })
    .await
    .map_err(|e| format!("删除版本任务失败：{e}"))??;
    manager.finish_idle();
    if removed_active {
        emit_settled(app, manager);
    }
    log::info!(
        "[recognition] 已删除本地模型版本：{version}（删除的是当前生效版本：{removed_active}）"
    );
    Ok(manager.status(app))
}

/// 删除已安装模型资源（清空 current、全部版本目录与暂存目录，保留版本列表缓存）
pub async fn remove_models(
    app: &AppHandle,
    manager: &RecognitionManager,
) -> Result<RecognitionModelStatus, String> {
    if manager.is_installing() {
        return Err("模型下载或切换任务正在进行中，请等待完成或先取消".to_string());
    }
    let root = manager.resource_root(app)?;
    manager.invalidate_engine();
    manager.finish_idle();
    let root_owned = root.clone();
    tokio::task::spawn_blocking(move || storage::remove_all_models(&root_owned))
        .await
        .map_err(|e| format!("删除模型目录任务失败：{e}"))??;
    log::info!("[recognition] 已删除角色识别模型资源（{}）", unix_now());
    Ok(manager.status(app))
}
