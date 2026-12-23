//! 本地推理运行时配置：线程数、Top-K 与置信度阈值的读写、校验与有效配置解析。
//!
//! 存储布局：
//! - 资源根目录 `runtime-config.json`：`{ shared, sharedConfig }`，默认 `shared = true`
//! - 版本目录 `{version}/runtime-config.json`（当前版本即 `current/`）：单个 `RecognitionRuntimeConfig`
//! - 配置文件不属于模型包 manifest 校验范围，切换版本时随目录迁移；清空模型时共享配置保留

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::recognition::config::{
    DEFAULT_INTRA_THREADS, DEFAULT_THRESHOLD, DEFAULT_TOP_K, MAX_CUSTOM_THRESHOLD,
    MAX_INTRA_THREADS, MAX_TOP_K, MIN_CUSTOM_THRESHOLD, MIN_INTRA_THREADS, MIN_TOP_K,
    RUNTIME_CONFIG_FILE_NAME,
};
use crate::recognition::storage;
use crate::recognition::types::{
    RecognitionRuntimeConfig, RecognitionRuntimeConfigState, RecognitionRuntimeConfigVersion,
};

impl Default for RecognitionRuntimeConfig {
    fn default() -> Self {
        Self {
            intra_threads: DEFAULT_INTRA_THREADS,
            top_k: DEFAULT_TOP_K,
            threshold: None,
        }
    }
}

impl RecognitionRuntimeConfig {
    /// 校验用户提交的配置（范围与有限值），非法时返回可展示错误
    pub fn validate(&self) -> Result<(), String> {
        if !(MIN_INTRA_THREADS..=MAX_INTRA_THREADS).contains(&self.intra_threads) {
            return Err(format!(
                "推理线程数需在 {MIN_INTRA_THREADS}–{MAX_INTRA_THREADS} 之间"
            ));
        }
        if !(MIN_TOP_K..=MAX_TOP_K).contains(&self.top_k) {
            return Err(format!("候选数量需在 {MIN_TOP_K}–{MAX_TOP_K} 之间"));
        }
        if let Some(threshold) = self.threshold {
            if !threshold.is_finite()
                || !(MIN_CUSTOM_THRESHOLD..=MAX_CUSTOM_THRESHOLD).contains(&threshold)
            {
                return Err(format!(
                    "自定义阈值需在 {MIN_CUSTOM_THRESHOLD}–{MAX_CUSTOM_THRESHOLD} 之间"
                ));
            }
        }
        Ok(())
    }

    /// 读取磁盘配置时做容错归一化：越界数值夹紧，非法阈值回退模型默认
    pub fn normalized(&self) -> Self {
        let intra_threads = self
            .intra_threads
            .clamp(MIN_INTRA_THREADS, MAX_INTRA_THREADS);
        let top_k = self.top_k.clamp(MIN_TOP_K, MAX_TOP_K);
        let threshold = self.threshold.filter(|value| {
            value.is_finite() && (MIN_CUSTOM_THRESHOLD..=MAX_CUSTOM_THRESHOLD).contains(value)
        });
        Self {
            intra_threads,
            top_k,
            threshold,
        }
    }

    /// 解析生效阈值：自定义阈值优先，其次模型清单阈值，最后内置默认值
    pub fn effective_threshold(&self, model_threshold: Option<f32>) -> f32 {
        self.threshold
            .filter(|value| {
                value.is_finite() && (MIN_CUSTOM_THRESHOLD..=MAX_CUSTOM_THRESHOLD).contains(value)
            })
            .or_else(|| model_threshold.filter(|value| *value > 0.0 && value.is_finite()))
            .unwrap_or(DEFAULT_THRESHOLD)
    }
}

/// 资源根目录下的共享配置文件和共用开关
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct SharedRuntimeConfigFile {
    shared: bool,
    shared_config: RecognitionRuntimeConfig,
}

impl Default for SharedRuntimeConfigFile {
    fn default() -> Self {
        Self {
            shared: true,
            shared_config: RecognitionRuntimeConfig::default(),
        }
    }
}

/// 资源根目录共享配置文件路径
pub fn runtime_config_path(root: &Path) -> PathBuf {
    root.join(RUNTIME_CONFIG_FILE_NAME)
}

/// 版本目录独立配置文件路径
pub fn version_runtime_config_path(version_dir: &Path) -> PathBuf {
    version_dir.join(RUNTIME_CONFIG_FILE_NAME)
}

/// 读取资源根目录共享配置状态（文件不存在或损坏时回退默认值）
fn read_shared_file(root: &Path) -> SharedRuntimeConfigFile {
    let path = runtime_config_path(root);
    if !path.is_file() {
        return SharedRuntimeConfigFile::default();
    }
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(error) => {
            log::warn!(
                "[recognition] 读取运行时配置 {} 失败：{error}，已回退默认配置",
                path.display()
            );
            return SharedRuntimeConfigFile::default();
        }
    };
    match serde_json::from_str::<SharedRuntimeConfigFile>(&raw) {
        Ok(file) => SharedRuntimeConfigFile {
            shared: file.shared,
            shared_config: file.shared_config.normalized(),
        },
        Err(error) => {
            log::warn!(
                "[recognition] 解析运行时配置 {} 失败：{error}，已回退默认配置",
                path.display()
            );
            SharedRuntimeConfigFile::default()
        }
    }
}

/// 读取版本目录独立配置（文件不存在返回 None；损坏时回退默认值）
fn read_version_config(version_dir: &Path) -> Option<RecognitionRuntimeConfig> {
    let path = version_runtime_config_path(version_dir);
    if !path.is_file() {
        return None;
    }
    match fs::read_to_string(&path)
        .map_err(|error| format!("{error}"))
        .and_then(|raw| serde_json::from_str::<RecognitionRuntimeConfig>(&raw).map_err(|error| format!("{error}")))
    {
        Ok(config) => Some(config.normalized()),
        Err(error) => {
            log::warn!(
                "[recognition] 解析版本运行时配置 {} 失败：{error}，已回退默认配置",
                path.display()
            );
            Some(RecognitionRuntimeConfig::default())
        }
    }
}

/// 原子写入 JSON：先写临时文件再改名，失败时保留原文件
fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("创建运行时配置目录失败：{error}"))?;
    }
    let json = serde_json::to_string_pretty(value)
        .map_err(|error| format!("序列化运行时配置失败：{error}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, json).map_err(|error| format!("写入运行时配置临时文件失败：{error}"))?;
    if let Err(first_error) = fs::rename(&tmp_path, path) {
        if path.exists() {
            if let Err(remove_error) = fs::remove_file(path) {
                let _ = fs::remove_file(&tmp_path);
                return Err(format!("替换运行时配置失败：{remove_error}"));
            }
            if let Err(second_error) = fs::rename(&tmp_path, path) {
                let _ = fs::remove_file(&tmp_path);
                return Err(format!("替换运行时配置失败：{second_error}"));
            }
        } else {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("保存运行时配置失败：{first_error}"));
        }
    }
    Ok(())
}

/// 收集弹窗所需状态：共享开关、共享配置与各已安装版本的有效配置
pub fn collect_state(root: &Path) -> RecognitionRuntimeConfigState {
    let file = read_shared_file(root);
    let mut versions: Vec<RecognitionRuntimeConfigVersion> =
        storage::installed_version_dirs(root)
            .into_iter()
            .map(|entry| {
                let own_config =
                    read_version_config(&entry.dir).unwrap_or_else(RecognitionRuntimeConfig::default);
                let config = if file.shared {
                    file.shared_config.clone()
                } else {
                    own_config
                };
                RecognitionRuntimeConfigVersion {
                    version: entry.version,
                    active: entry.active,
                    config,
                    model_threshold: Some(entry.model_threshold),
                }
            })
            .collect();
    versions.sort_by(|a, b| {
        b.active
            .cmp(&a.active)
            .then_with(|| b.version.cmp(&a.version))
    });
    RecognitionRuntimeConfigState {
        shared: file.shared,
        shared_config: file.shared_config,
        versions,
    }
}

/// 设置是否所有版本共用配置；关闭共用时为缺少独立配置文件的版本复制共享配置
pub fn set_shared(root: &Path, shared: bool) -> Result<(), String> {
    let mut file = read_shared_file(root);
    let was_shared = file.shared;
    file.shared = shared;
    write_json_atomic(&runtime_config_path(root), &file)?;
    if was_shared && !shared {
        for entry in storage::installed_version_dirs(root) {
            let path = version_runtime_config_path(&entry.dir);
            if !path.is_file() {
                write_json_atomic(&path, &file.shared_config).map_err(|error| {
                    format!("初始化版本 {} 的独立配置失败：{error}", entry.version)
                })?;
            }
        }
    }
    log::info!(
        "[recognition] 运行时配置共用开关已{}",
        if shared { "开启" } else { "关闭" }
    );
    Ok(())
}

/// 保存配置：共用模式下仅允许保存共享配置；非共用模式下按版本写入各自目录
pub fn save_config(
    root: &Path,
    version: Option<&str>,
    config: &RecognitionRuntimeConfig,
) -> Result<(), String> {
    config.validate()?;
    let file = read_shared_file(root);
    if file.shared {
        if let Some(version) = version.map(str::trim).filter(|value| !value.is_empty()) {
            return Err(format!(
                "当前所有版本共用同一份配置，无法单独保存版本 {version} 的配置"
            ));
        }
        let mut next = file;
        next.shared_config = config.clone();
        write_json_atomic(&runtime_config_path(root), &next)?;
        log::info!(
            "[recognition] 已保存共享运行时配置：线程={} TopK={} 阈值={:?}",
            config.intra_threads,
            config.top_k,
            config.threshold
        );
        return Ok(());
    }

    let version = version
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "请指定要保存配置的模型版本".to_string())?;
    let entry = storage::installed_version_dirs(root)
        .into_iter()
        .find(|item| item.version == version)
        .ok_or_else(|| format!("本地未安装模型版本 {version}"))?;
    write_json_atomic(&version_runtime_config_path(&entry.dir), config)?;
    log::info!(
        "[recognition] 已保存版本 {version} 运行时配置：线程={} TopK={} 阈值={:?}",
        config.intra_threads,
        config.top_k,
        config.threshold
    );
    Ok(())
}

/// 解析当前生效的运行时配置（引擎加载、识别默认可选参数使用）
pub fn effective_config(root: &Path) -> RecognitionRuntimeConfig {
    let file = read_shared_file(root);
    if file.shared {
        return file.shared_config;
    }
    read_version_config(&storage::current_dir(root))
        .unwrap_or_else(RecognitionRuntimeConfig::default)
}

/// 删除重复版本目录前保留独立配置：目标目录缺失配置且来源目录存在配置时复制过去
pub fn preserve_version_config(source_dir: &Path, destination_dir: &Path) {
    let destination = version_runtime_config_path(destination_dir);
    if destination.is_file() {
        return;
    }
    let source = version_runtime_config_path(source_dir);
    if !source.is_file() {
        return;
    }
    if let Some(parent) = destination.parent() {
        if let Err(error) = fs::create_dir_all(parent) {
            log::warn!("[recognition] 创建配置保留目录失败：{error}");
            return;
        }
    }
    match fs::copy(&source, &destination) {
        Ok(_) => log::info!(
            "[recognition] 已保留版本运行时配置：{} -> {}",
            source.display(),
            destination.display()
        ),
        Err(error) => log::warn!(
            "[recognition] 保留版本运行时配置失败（{} -> {}）：{error}",
            source.display(),
            destination.display()
        ),
    }
}
