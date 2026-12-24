//! 本地角色识别模块入口与 Tauri 命令（桌面端与 Android 端共用）。
//!
//! 模块划分：
//! - `config`：推理口径、目录常量与清单地址
//! - `types`：命令返回、事件与模型包清单类型
//! - `detect` / `ccip` / `knn` / `engine`：不依赖 Tauri 的推理核心
//! - `storage`：`current/` 与 `{version}/` 目录布局、完整性校验、对比复用、切换与清理
//! - `releases`：GitHub Releases 版本列表与本地缓存
//! - `model_store`：安装状态机、下载、进度事件、版本切换/删除与资源目录管理

mod ccip;
mod config;
mod detect;
mod engine;
mod knn;
mod model_store;
mod releases;
mod runtime_config;
#[cfg(test)]
mod tests;
mod storage;
mod types;

pub use model_store::RecognitionManager;

use std::collections::VecDeque;
use std::path::{Path, PathBuf};

use tauri::ipc::Response;
use tauri::{AppHandle, Manager as _, State};

use crate::recognition::config::{
    IMAGE_EXTENSIONS, MAX_IMAGE_BYTES, MAX_SCAN_IMAGES, MAX_TOP_K, MIN_TOP_K,
};
use crate::recognition::types::{
    RecognitionModelStatus, RecognitionResult, RecognitionRuntimeConfig,
    RecognitionRuntimeConfigState, RecognitionScanImage, RecognitionScanResult,
    RecognitionVersionList,
};

/// 校验前端传入的本地图片路径（来自文件选择框或拖放事件）
fn validate_image_path(path: &str) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("图片路径为空".to_string());
    }
    let path_buf = PathBuf::from(trimmed);
    let metadata = std::fs::metadata(&path_buf)
        .map_err(|e| format!("无法访问图片文件：{e}"))?;
    if !metadata.is_file() {
        return Err("所选路径不是文件".to_string());
    }
    if metadata.len() == 0 {
        return Err("图片文件为空".to_string());
    }
    if metadata.len() > MAX_IMAGE_BYTES {
        return Err(format!(
            "图片文件过大（上限 {} MB）",
            MAX_IMAGE_BYTES / 1024 / 1024
        ));
    }
    let extension = path_buf
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .unwrap_or_default();
    if !IMAGE_EXTENSIONS.contains(&extension.as_str()) {
        return Err(format!(
            "不支持的图片格式：.{}（支持 png / jpg / jpeg / webp / bmp / gif）",
            if extension.is_empty() { "未知" } else { &extension }
        ));
    }
    Ok(path_buf)
}

/// 查询模型资源状态
#[tauri::command]
pub async fn get_recognition_model_status(app: AppHandle) -> RecognitionModelStatus {
    let manager = app.state::<RecognitionManager>();
    manager.status(&app)
}

/// 首次使用：从配置地址下载模型资源（只请求一次最新清单）
#[tauri::command]
pub async fn install_recognition_models(
    app: AppHandle,
    manager: State<'_, RecognitionManager>,
    proxy: Option<String>,
) -> Result<RecognitionModelStatus, String> {
    model_store::install_from_remote(app, manager.inner(), proxy).await
}

/// 列出可用的模型版本（GitHub Releases + 本地安装状态，带缓存）
#[tauri::command]
pub async fn list_recognition_versions(
    app: AppHandle,
    manager: State<'_, RecognitionManager>,
    refresh: Option<bool>,
    token: Option<String>,
    proxy: Option<String>,
) -> Result<RecognitionVersionList, String> {
    model_store::list_versions(&app, manager.inner(), refresh.unwrap_or(false), token, proxy).await
}

/// 切换或更新到指定模型版本
#[tauri::command]
pub async fn apply_recognition_version(
    app: AppHandle,
    manager: State<'_, RecognitionManager>,
    version: String,
    proxy: Option<String>,
) -> Result<RecognitionModelStatus, String> {
    model_store::apply_version(app, manager.inner(), &version, proxy).await
}

/// 删除本地非当前版本模型目录
#[tauri::command]
pub async fn remove_recognition_version(
    app: AppHandle,
    manager: State<'_, RecognitionManager>,
    version: String,
) -> Result<RecognitionModelStatus, String> {
    model_store::remove_version(&app, manager.inner(), &version).await
}

/// 取消进行中的模型下载/切换
#[tauri::command]
pub fn cancel_recognition_model_install(
    manager: State<'_, RecognitionManager>,
) -> Result<(), String> {
    manager.request_cancel();
    Ok(())
}

/// 删除已安装的模型资源（清空 current、全部版本目录与暂存目录）
#[tauri::command]
pub async fn remove_recognition_models(
    app: AppHandle,
    manager: State<'_, RecognitionManager>,
) -> Result<RecognitionModelStatus, String> {
    model_store::remove_models(&app, manager.inner()).await
}

/// 获取角色识别默认资源目录（`app_local_data_dir()/recognition`，不存在时创建）
#[tauri::command]
pub fn get_recognition_default_resource_path(app: AppHandle) -> Result<String, String> {
    let root = model_store::default_resource_root(&app)?;
    Ok(root.to_string_lossy().into_owned())
}

/// 切换角色识别资源根目录（空值回退默认路径）
#[tauri::command]
pub async fn set_recognition_resource_root(
    app: AppHandle,
    manager: State<'_, RecognitionManager>,
    root: String,
) -> Result<(), String> {
    model_store::set_resource_root(&app, manager.inner(), &root)
}

/// 在系统文件管理器中打开角色识别资源文件夹（桌面端）
#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn open_recognition_resource_folder(app: AppHandle, root: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let root = root.trim();
    if root.is_empty() {
        return Err("请先在设置中配置角色识别资源文件夹路径".into());
    }
    let root_path = std::path::Path::new(root);
    if !root_path.is_dir() {
        return Err(format!("角色识别资源目录不存在或不是文件夹：{root}"));
    }
    let canonical_root = std::fs::canonicalize(root_path)
        .map_err(|error| format!("解析角色识别资源目录失败：{error}"))?;
    app.opener()
        .open_path(canonical_root.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| format!("打开角色识别资源文件夹失败：{error}"))
}

/// Android 端无法在系统文件管理器中打开应用私有模型目录
#[cfg(target_os = "android")]
#[tauri::command]
pub fn open_recognition_resource_folder(_app: AppHandle, _root: String) -> Result<(), String> {
    Err("Android 端无法在系统文件管理器中打开应用私有模型目录，可在设置页查看资源路径".to_string())
}

/// 判断文件扩展名是否为受支持的图片
fn is_image_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .map(|ext| IMAGE_EXTENSIONS.contains(&ext.as_str()))
        .unwrap_or(false)
}

/// 扫描目录收集图片：递归遍历、按相对路径排序、超过上限截断，不跟随符号链接目录
fn scan_images_in_dir(directory: &str, recursive: bool) -> Result<RecognitionScanResult, String> {
    let trimmed = directory.trim();
    if trimmed.is_empty() {
        return Err("图片文件夹路径为空".to_string());
    }
    let root_path = PathBuf::from(trimmed);
    let metadata = std::fs::metadata(&root_path)
        .map_err(|e| format!("无法访问图片文件夹：{e}"))?;
    if !metadata.is_dir() {
        return Err("所选路径不是文件夹".to_string());
    }
    let canonical_root = std::fs::canonicalize(&root_path)
        .map_err(|e| format!("解析图片文件夹失败：{e}"))?;

    let mut found: Vec<RecognitionScanImage> = Vec::new();
    let mut truncated = false;
    let mut queue: VecDeque<PathBuf> = VecDeque::new();
    queue.push_back(canonical_root.clone());
    'traverse: while let Some(dir) = queue.pop_front() {
        let entries = match std::fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        let mut paths: Vec<PathBuf> = entries
            .filter_map(|entry| entry.ok().map(|item| item.path()))
            .collect();
        paths.sort();
        for path in paths {
            let file_type = match std::fs::symlink_metadata(&path) {
                Ok(meta) => meta.file_type(),
                Err(_) => continue,
            };
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                if recursive {
                    queue.push_back(path);
                }
                continue;
            }
            if !file_type.is_file() || !is_image_file(&path) {
                continue;
            }
            let rel = path
                .strip_prefix(&canonical_root)
                .map(|value| value.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| {
                    path.file_name()
                        .map(|name| name.to_string_lossy().into_owned())
                        .unwrap_or_default()
                });
            found.push(RecognitionScanImage {
                path: path.to_string_lossy().into_owned(),
                rel_path: rel,
            });
            // 超出上限立即停止遍历，避免扫描超大目录时长时间占用资源
            if found.len() > MAX_SCAN_IMAGES {
                truncated = true;
                break 'traverse;
            }
        }
    }

    found.sort_by(|a, b| {
        a.rel_path
            .to_lowercase()
            .cmp(&b.rel_path.to_lowercase())
            .then_with(|| a.rel_path.cmp(&b.rel_path))
    });
    if truncated {
        found.truncate(MAX_SCAN_IMAGES);
    }

    Ok(RecognitionScanResult {
        dir: trimmed.to_string(),
        images: found,
        truncated,
    })
}

/// 扫描目录下的图片（供批量识别使用）
#[tauri::command]
pub async fn scan_recognition_images(
    directory: String,
    recursive: Option<bool>,
) -> Result<RecognitionScanResult, String> {
    let recursive = recursive.unwrap_or(true);
    tokio::task::spawn_blocking(move || scan_images_in_dir(&directory, recursive))
        .await
        .map_err(|e| format!("扫描图片目录任务异常：{e}"))?
}

/// 读取本地图片原始字节：供前端切换云端识别时上传到服务端（不经过推理引擎）
#[tauri::command]
pub async fn read_recognition_image_file(path: String) -> Result<Response, String> {
    let image_path = validate_image_path(&path)?;
    let bytes = tokio::task::spawn_blocking(move || {
        std::fs::read(&image_path).map_err(|e| format!("读取图片文件失败：{e}"))
    })
    .await
    .map_err(|e| format!("读取图片任务异常：{e}"))??;
    Ok(Response::new(bytes))
}

/// 识别本地图片：返回头部框、每个头的 Top-K 候选与整图兜底候选
#[tauri::command]
pub async fn recognize_local_image(
    app: AppHandle,
    path: String,
    top_k: Option<usize>,
) -> Result<RecognitionResult, String> {
    let image_path = validate_image_path(&path)?;
    let explicit_top_k = top_k;
    let app_handle = app.clone();
    // 推理为 CPU 密集操作，放到阻塞线程池并在引擎互斥锁上串行执行
    tokio::task::spawn_blocking(move || {
        let manager = app_handle.state::<RecognitionManager>();
        let engine = manager.engine(&app_handle)?;
        let mut engine_guard = engine
            .lock()
            .map_err(|_| "识别引擎状态异常，请重试".to_string())?;
        let top_k = explicit_top_k
            .unwrap_or_else(|| engine_guard.top_k())
            .clamp(MIN_TOP_K, MAX_TOP_K);
        engine_guard.recognize_file(&image_path, top_k)
    })
    .await
    .map_err(|e| format!("识别任务异常：{e}"))?
}

/// 读取本地推理运行时配置（共享开关、共享配置与各版本有效配置）
#[tauri::command]
pub async fn get_recognition_runtime_configs(
    app: AppHandle,
    manager: State<'_, RecognitionManager>,
) -> Result<RecognitionRuntimeConfigState, String> {
    model_store::get_runtime_configs(&app, manager.inner()).await
}

/// 切换“所有版本共用同一份配置”开关
#[tauri::command]
pub async fn set_recognition_runtime_config_shared(
    app: AppHandle,
    manager: State<'_, RecognitionManager>,
    shared: bool,
) -> Result<RecognitionRuntimeConfigState, String> {
    model_store::set_runtime_config_shared(&app, manager.inner(), shared).await
}

/// 保存本地推理运行时配置（共用模式保存共享配置，非共用模式按版本保存）
#[tauri::command]
pub async fn save_recognition_runtime_config(
    app: AppHandle,
    manager: State<'_, RecognitionManager>,
    version: Option<String>,
    config: RecognitionRuntimeConfig,
) -> Result<RecognitionRuntimeConfigState, String> {
    model_store::save_runtime_config(&app, manager.inner(), version, config).await
}
