//! 识别模型本地存储：目录布局、完整性校验、对比复用、版本切换与清理。
//!
//! 资源根目录布局：
//! - `current/`：当前生效模型（`manifest.json` + 模型文件），引擎固定从此目录加载
//! - `{version}/`：其他已安装版本，结构同 `current/`，可离线切回
//! - `.staging/{version}/`：下载暂存，取消/失败重试时复用已校验文件
//! - `.cache/releases.json`：Release 列表缓存

use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::recognition::config::{
    is_valid_version_name, CACHE_DIR_NAME, CCIP_MODEL_PATH, CURRENT_DIR_NAME, EMBEDDINGS_PATH,
    HEAD_MODEL_PATH, LABELS_PATH, MANIFEST_FILE_NAME, STAGING_DIR_NAME,
};
use crate::recognition::types::{
    InstalledModelFile, ModelManifest, ModelManifestFile, RecognitionInstalledVersion,
};

/// 当前生效模型目录
pub fn current_dir(root: &Path) -> PathBuf {
    root.join(CURRENT_DIR_NAME)
}

/// 指定版本的目录（不含 current）
pub fn version_dir(root: &Path, version: &str) -> PathBuf {
    root.join(version)
}

/// 指定版本的暂存目录
pub fn staging_dir(root: &Path, version: &str) -> PathBuf {
    root.join(STAGING_DIR_NAME).join(version)
}

/// 版本列表缓存文件
pub fn releases_cache_path(root: &Path) -> PathBuf {
    root.join(CACHE_DIR_NAME).join(crate::recognition::config::RELEASES_CACHE_FILE_NAME)
}

/// 十六进制编码（小写）
pub fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// 计算文件 SHA256（阻塞版本，调用方放进 spawn_blocking）
pub fn sha256_file_blocking(path: &Path) -> Result<String, String> {
    let mut file =
        fs::File::open(path).map_err(|e| format!("打开文件 {} 失败：{e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|e| format!("读取文件 {} 失败：{e}", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hex_encode(&hasher.finalize()))
}

/// 文件是否与清单条目一致（先比较大小，再计算 SHA256）
pub fn file_matches_sync(path: &Path, file: &ModelManifestFile) -> bool {
    let metadata = match fs::metadata(path) {
        Ok(metadata) => metadata,
        Err(_) => return false,
    };
    if !metadata.is_file() || metadata.len() != file.bytes {
        return false;
    }
    match sha256_file_blocking(path) {
        Ok(actual) => actual.eq_ignore_ascii_case(&file.sha256),
        Err(_) => false,
    }
}

/// 只按大小判断文件是否存在且完整（状态查询、快速路径使用）
pub fn file_size_matches(path: &Path, file: &ModelManifestFile) -> bool {
    fs::metadata(path)
        .map(|metadata| metadata.is_file() && metadata.len() == file.bytes)
        .unwrap_or(false)
}

/// 读取目录下的模型包清单
pub fn read_manifest_from_dir(dir: &Path) -> Result<ModelManifest, String> {
    let manifest_path = dir.join(MANIFEST_FILE_NAME);
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("读取模型包清单 {} 失败：{e}", manifest_path.display()))?;
    serde_json::from_str(&raw).map_err(|e| describe_manifest_parse_error(&raw, &e))
}

/// 当前生效版本的清单（不存在或损坏时返回 None）
pub fn current_manifest(root: &Path) -> Option<ModelManifest> {
    let manifest = read_manifest_from_dir(&current_dir(root)).ok()?;
    if is_valid_version_name(&manifest.version) {
        Some(manifest)
    } else {
        None
    }
}

/// 检查目录内所有文件是否存在且大小一致
pub fn status_files(dir: &Path, manifest: &ModelManifest) -> (Vec<InstalledModelFile>, bool) {
    let files: Vec<InstalledModelFile> = manifest
        .files
        .iter()
        .map(|file| InstalledModelFile {
            path: file.path.clone(),
            bytes: file.bytes,
            present: file_size_matches(&dir.join(&file.path), file),
        })
        .collect();
    let all_present = !files.is_empty() && files.iter().all(|file| file.present);
    (files, all_present)
}

/// 完整校验版本目录：清单存在且所有文件大小与 SHA256 一致
pub fn verify_version_dir(dir: &Path, manifest: &ModelManifest) -> bool {
    !manifest.files.is_empty()
        && manifest
            .files
            .iter()
            .all(|file| file_matches_sync(&dir.join(&file.path), file))
}

/// 本地已安装版本目录条目（清单 + 目录）
struct LocalVersionEntry {
    version: String,
    dir: PathBuf,
    manifest: ModelManifest,
    active: bool,
}

/// 本地已安装版本目录的基础信息（运行时配置与版本切换保留用）
#[derive(Debug, Clone)]
pub struct InstalledVersionDir {
    pub version: String,
    pub dir: PathBuf,
    pub active: bool,
    /// 生效的模型清单阈值（清单未声明时回退内置默认值）
    pub model_threshold: f32,
}

/// 收集本地已安装版本及其配置读写所需信息
pub fn installed_version_dirs(root: &Path) -> Vec<InstalledVersionDir> {
    collect_local_entries(root)
        .into_iter()
        .map(|entry| InstalledVersionDir {
            model_threshold: if entry.manifest.model.threshold > 0.0 {
                entry.manifest.model.threshold
            } else {
                crate::recognition::config::DEFAULT_THRESHOLD
            },
            version: entry.version,
            dir: entry.dir,
            active: entry.active,
        })
        .collect()
}

/// 收集本地已安装版本：`current`（active=true）与 `{version}/` 目录
fn collect_local_entries(root: &Path) -> Vec<LocalVersionEntry> {
    let mut entries_out = Vec::new();
    let current = current_dir(root);
    if let Ok(manifest) = read_manifest_from_dir(&current) {
        if is_valid_version_name(&manifest.version) {
            entries_out.push(LocalVersionEntry {
                version: manifest.version.clone(),
                dir: current,
                manifest,
                active: true,
            });
        }
    }

    let Ok(entries) = fs::read_dir(root) else {
        return entries_out;
    };
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_valid_version_name(&name) || name.eq_ignore_ascii_case(CURRENT_DIR_NAME) {
            continue;
        }
        let dir = entry.path();
        let Ok(manifest) = read_manifest_from_dir(&dir) else {
            continue;
        };
        if manifest.version != name {
            log::warn!(
                "[recognition] 忽略版本目录 {}：清单版本号为 {}",
                name,
                manifest.version
            );
            continue;
        }
        entries_out.push(LocalVersionEntry {
            version: name,
            dir,
            manifest,
            active: false,
        });
    }
    entries_out
}

/// 是否为识别模型文件（`models/` 目录下的头部检测与 CCIP 模型）
fn is_model_file_path(path: &str) -> bool {
    path.starts_with("models/")
}

/// 清单中各类文件字节数统计
struct ManifestBytes {
    head_model: u64,
    ccip_model: u64,
    model_total: u64,
    vector: u64,
}

/// 清单中识别模型文件（头部检测 / CCIP）与非模型（向量、清单等）文件的字节数统计
fn manifest_byte_split(manifest: &ModelManifest) -> ManifestBytes {
    let mut stats = ManifestBytes {
        head_model: 0,
        ccip_model: 0,
        model_total: 0,
        vector: 0,
    };
    for file in &manifest.files {
        if file.path == HEAD_MODEL_PATH {
            stats.head_model += file.bytes;
        } else if file.path == CCIP_MODEL_PATH {
            stats.ccip_model += file.bytes;
        }
        if is_model_file_path(&file.path) {
            stats.model_total += file.bytes;
        } else {
            stats.vector += file.bytes;
        }
    }
    stats
}

/// 另一个版本目录是否完整包含并引用了目标清单中的全部识别模型文件（同路径、大小与 SHA256 一致）
fn manifest_shares_models(
    target: &ModelManifest,
    other: &ModelManifest,
    other_dir: &Path,
) -> bool {
    let model_files: Vec<&ModelManifestFile> = target
        .files
        .iter()
        .filter(|file| is_model_file_path(&file.path))
        .collect();
    if model_files.is_empty() {
        return false;
    }
    model_files.iter().all(|file| {
        let same_declaration = other.files.iter().any(|candidate| {
            candidate.path == file.path
                && candidate.bytes == file.bytes
                && candidate.sha256.eq_ignore_ascii_case(&file.sha256)
        });
        if !same_declaration {
            return false;
        }
        fs::metadata(other_dir.join(&file.path))
            .map(|metadata| metadata.len() == file.bytes)
            .unwrap_or(false)
    })
}

/// 扫描本地已安装版本：`current`（active=true）与 `{version}/` 目录，
/// 并计算识别模型是否仍被其他本地版本引用（用于删除时区分“仅删向量”与“全删含模型”）。
pub fn list_local_versions(root: &Path) -> Vec<RecognitionInstalledVersion> {
    let entries = collect_local_entries(root);
    let mut versions: Vec<RecognitionInstalledVersion> = entries
        .iter()
        .map(|entry| {
            let stats = manifest_byte_split(&entry.manifest);
            let model_shared = entries.iter().any(|other| {
                other.dir != entry.dir
                    && manifest_shares_models(&entry.manifest, &other.manifest, &other.dir)
            });
            RecognitionInstalledVersion {
                version: entry.version.clone(),
                size_bytes: entry.manifest.declared_total_bytes(),
                active: entry.active,
                model_shared,
                head_model_bytes: stats.head_model,
                ccip_model_bytes: stats.ccip_model,
                model_bytes: stats.model_total,
                vector_bytes: stats.vector,
            }
        })
        .collect();
    // 当前生效版本排前，其余按版本号倒序
    versions.sort_by(|left, right| match (left.active, right.active) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => right.version.cmp(&left.version),
    });
    versions
}

/// 在本地（current 与其他版本目录）中查找与清单条目完全一致的文件
pub fn find_reusable_file(
    root: &Path,
    file: &ModelManifestFile,
    exclude_version: Option<&str>,
) -> Option<PathBuf> {
    let candidates = [
        current_dir(root).join(&file.path),
        // 其余版本目录在下方扫描
    ];
    if file_matches_sync(&candidates[0], file) {
        return Some(candidates[0].clone());
    }
    let entries = fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_valid_version_name(&name) || name.eq_ignore_ascii_case(CURRENT_DIR_NAME) {
            continue;
        }
        if exclude_version.is_some_and(|excluded| excluded == name) {
            continue;
        }
        let candidate = entry.path().join(&file.path);
        if file_matches_sync(&candidate, file) {
            return Some(candidate);
        }
    }
    None
}

/// 复用本地文件：优先硬链接（同卷零拷贝、不占额外空间），失败回退复制
pub fn link_or_copy(src: &Path, dst: &Path) -> Result<(), String> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建目录 {} 失败：{e}", parent.display()))?;
    }
    if dst.exists() {
        fs::remove_file(dst).map_err(|e| format!("清理目标文件 {} 失败：{e}", dst.display()))?;
    }
    if fs::hard_link(src, dst).is_ok() {
        return Ok(());
    }
    fs::copy(src, dst)
        .map(|_| ())
        .map_err(|e| format!("复制文件到 {} 失败：{e}", dst.display()))
}

/// 目录改名：Windows 下文件句柄或索引器短暂占用会返回“拒绝访问”(5) 或“共享冲突”(32/33)，稍候重试
fn rename_dir_with_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut attempt = 0usize;
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(error) => {
                let transient =
                    cfg!(windows) && matches!(error.raw_os_error(), Some(5) | Some(32) | Some(33));
                if !transient || attempt >= 30 {
                    return Err(error);
                }
                attempt += 1;
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }
    }
}

/// 递归复制目录内容（Windows 下目录改名因文件句柄占用失败时的回退方案）
fn copy_dir_recursive(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let dest = to.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &dest)?;
        } else {
            if dest.exists() {
                let _ = fs::remove_file(&dest);
            }
            fs::copy(entry.path(), &dest)?;
        }
    }
    Ok(())
}

/// 切换本地已安装版本：旧 `current` 改名为旧版本号目录，目标版本目录改名为 `current`
pub fn switch_local_version(root: &Path, version: &str) -> Result<(), String> {
    if !is_valid_version_name(version) {
        return Err(format!("版本号不合法：{version}"));
    }
    let current = current_dir(root);
    let target = version_dir(root, version);
    if !target.is_dir() {
        return Err(format!("本地未找到版本目录：{version}"));
    }
    if !current.exists() {
        rename_dir_with_retry(&target, &current).map_err(|e| format!("切换模型版本失败：{e}"))?;
        return Ok(());
    }

    let old_version = current_manifest(root)
        .map(|manifest| manifest.version)
        .filter(|old| is_valid_version_name(old));
    if old_version.as_deref() == Some(version) {
        // 当前已是目标版本：清理重复的版本目录，保留其中独有的运行时配置
        crate::recognition::runtime_config::preserve_version_config(&target, &current);
        let _ = fs::remove_dir_all(&target);
        return Ok(());
    }

    let swap_tmp = root.join(".swap-old");
    if swap_tmp.exists() {
        let _ = fs::remove_dir_all(&swap_tmp);
    }
    rename_dir_with_retry(&current, &swap_tmp).map_err(|e| format!("切换模型版本失败：{e}"))?;

    if let Some(old) = &old_version {
        let old_dir = version_dir(root, old);
        if old_dir.exists() {
            crate::recognition::runtime_config::preserve_version_config(&old_dir, &swap_tmp);
            let _ = fs::remove_dir_all(&old_dir);
        }
        if let Err(e) = rename_dir_with_retry(&swap_tmp, &old_dir) {
            let _ = rename_dir_with_retry(&swap_tmp, &current);
            return Err(format!("保留旧版本目录失败：{e}"));
        }
    } else {
        let _ = fs::remove_dir_all(&swap_tmp);
    }

    if let Err(e) = rename_dir_with_retry(&target, &current) {
        // 回滚：把旧版本目录移回 current
        if let Some(old) = &old_version {
            let old_dir = version_dir(root, old);
            if old_dir.exists() {
                let _ = rename_dir_with_retry(&old_dir, &swap_tmp);
            }
        }
        let _ = rename_dir_with_retry(&swap_tmp, &current);
        return Err(format!("切换模型版本失败：{e}"));
    }
    Ok(())
}

/// 安装完成：把暂存目录提升为 `current`，原 `current` 保留为旧版本号目录
pub fn promote_staging(
    root: &Path,
    staging: &Path,
    target_version: &str,
) -> Result<Option<String>, String> {
    if !is_valid_version_name(target_version) {
        return Err(format!("版本号不合法：{target_version}"));
    }
    let current = current_dir(root);
    let swap_tmp = root.join(".swap-old");
    if swap_tmp.exists() {
        let _ = fs::remove_dir_all(&swap_tmp);
    }

    let old_version = if current.exists() {
        let old = current_manifest(root).map(|manifest| manifest.version);
        rename_dir_with_retry(&current, &swap_tmp).map_err(|e| format!("替换当前模型目录失败：{e}"))?;
        old
    } else {
        None
    };

    log::info!(
        "[recognition] 提升暂存目录 {} -> {}（旧 current 存在：{}）",
        staging.display(),
        current.display(),
        old_version.is_some()
    );
    if let Err(rename_error) = rename_dir_with_retry(staging, &current) {
        // Windows 下目录改名可能因杀毒扫描、文件句柄短暂占用或硬链接目标被映射而报拒绝访问，
        // 改为逐文件复制写入 current（读取通常不受改名锁影响），避免直接失败。
        log::warn!(
            "[recognition] 暂存目录改名为 current 失败（{rename_error}），回退为逐文件复制写入 current"
        );
        let copy_result = (|| -> std::io::Result<()> {
            if current.exists() {
                fs::remove_dir_all(&current)?;
            }
            copy_dir_recursive(staging, &current)
        })();
        if let Err(copy_error) = copy_result {
            log::error!("[recognition] 复制写入 current 也失败：{copy_error}");
            if swap_tmp.exists() {
                let _ = rename_dir_with_retry(&swap_tmp, &current);
            }
            return Err(format!(
                "写入当前模型目录失败：{rename_error}；复制回退也失败：{copy_error}"
            ));
        }
        log::info!("[recognition] 已通过复制回退写入 current");
    }

    if swap_tmp.exists() {
        match old_version
            .as_deref()
            .filter(|old| is_valid_version_name(old) && *old != target_version)
        {
            Some(old) => {
                let old_dir = version_dir(root, old);
                if old_dir.exists() {
                    crate::recognition::runtime_config::preserve_version_config(&old_dir, &swap_tmp);
                    let _ = fs::remove_dir_all(&old_dir);
                }
                if let Err(e) = rename_dir_with_retry(&swap_tmp, &old_dir) {
                    log::warn!("[recognition] 保留旧版本 {old} 失败：{e}");
                    let _ = fs::remove_dir_all(&swap_tmp);
                }
            }
            None => {
                let _ = fs::remove_dir_all(&swap_tmp);
            }
        }
    }

    // 清理与当前版本重复的版本号目录（历史遗留或手动复制），保留其中独有的运行时配置
    let duplicate = version_dir(root, target_version);
    if duplicate.is_dir() {
        crate::recognition::runtime_config::preserve_version_config(&duplicate, &current);
        let _ = fs::remove_dir_all(&duplicate);
    }
    let staging_root = root.join(STAGING_DIR_NAME);
    if staging_root.exists() {
        let _ = fs::remove_dir_all(&staging_root);
    }
    Ok(old_version)
}

/// 删除目录：Windows 下文件句柄短暂占用会返回“拒绝访问/共享冲突”，稍候重试
fn remove_dir_all_with_retry(dir: &Path) -> std::io::Result<()> {
    let mut attempt = 0usize;
    loop {
        match fs::remove_dir_all(dir) {
            Ok(()) => return Ok(()),
            Err(error) => {
                let transient =
                    cfg!(windows) && matches!(error.raw_os_error(), Some(5) | Some(32) | Some(33));
                if !transient || attempt >= 30 || !dir.exists() {
                    return Err(error);
                }
                attempt += 1;
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }
    }
}

/// 删除指定本地版本目录（调用方保证不是当前生效版本）
pub fn remove_version_dir(root: &Path, version: &str) -> Result<(), String> {
    if !is_valid_version_name(version) {
        return Err(format!("版本号不合法：{version}"));
    }
    let dir = version_dir(root, version);
    if dir.is_dir() {
        remove_dir_all_with_retry(&dir).map_err(|e| format!("删除版本 {version} 失败：{e}"))?;
    }
    Ok(())
}

/// 删除本地已安装版本（允许删除当前生效版本：删除 `current/`；其他版本删除对应版本目录），
/// 同时清理该版本的下载暂存。返回是否删除了当前生效版本。
///
/// 说明：识别模型文件若被其他版本以硬链接共享，删除目录只会移除当前链接，
/// 实际释放的只有该版本的向量文件；仅当这是最后一个使用该模型的版本时才会释放模型数据。
pub fn remove_local_version(root: &Path, version: &str) -> Result<bool, String> {
    if !is_valid_version_name(version) {
        return Err(format!("版本号不合法：{version}"));
    }
    let current = current_dir(root);
    let is_active = current_manifest(root).map(|manifest| manifest.version).as_deref()
        == Some(version);
    let target = if is_active {
        current
    } else {
        version_dir(root, version)
    };
    if !target.join(MANIFEST_FILE_NAME).is_file() {
        return Err(format!("本地未安装版本 {version}"));
    }
    remove_dir_all_with_retry(&target).map_err(|e| format!("删除版本 {version} 失败：{e}"))?;
    let staging = staging_dir(root, version);
    if staging.is_dir() {
        let _ = remove_dir_all_with_retry(&staging);
    }
    Ok(is_active)
}

/// 清空模型资源：current、全部版本目录与暂存目录（保留版本列表缓存）
pub fn remove_all_models(root: &Path) -> Result<(), String> {
    for dir in [current_dir(root), root.join(STAGING_DIR_NAME)] {
        if dir.exists() {
            fs::remove_dir_all(&dir)
                .map_err(|e| format!("删除模型目录 {} 失败：{e}", dir.display()))?;
        }
    }
    let swap_tmp = root.join(".swap-old");
    if swap_tmp.exists() {
        let _ = fs::remove_dir_all(&swap_tmp);
    }
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if !file_type.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if !is_valid_version_name(&name) || name.eq_ignore_ascii_case(CURRENT_DIR_NAME) {
                continue;
            }
            let dir = entry.path();
            if dir.join(MANIFEST_FILE_NAME).is_file() {
                let _ = fs::remove_dir_all(&dir);
            }
        }
    }
    Ok(())
}

/// 校验清单：版本号、相对路径安全、文件大小与 SHA256 格式、必要文件齐全
pub fn validate_manifest(manifest: &ModelManifest) -> Result<(), String> {
    if !is_valid_version_name(&manifest.version) {
        return Err("模型包版本号不合法".to_string());
    }
    if manifest.files.is_empty() {
        return Err("模型包文件清单为空".to_string());
    }
    for file in &manifest.files {
        if !is_safe_relative_path(&file.path) {
            return Err(format!("模型包清单包含不安全路径：{}", file.path));
        }
        if file.bytes == 0 {
            return Err(format!("模型包文件大小无效：{}", file.path));
        }
        if file.sha256.len() != 64 || !file.sha256.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(format!("模型包文件 SHA256 无效：{}", file.path));
        }
        if file.url.trim().is_empty() {
            return Err(format!("模型包文件缺少下载地址：{}", file.path));
        }
    }
    for required in [HEAD_MODEL_PATH, CCIP_MODEL_PATH, EMBEDDINGS_PATH, LABELS_PATH] {
        if !manifest.files.iter().any(|file| file.path == required) {
            return Err(format!("模型包缺少必要文件：{required}"));
        }
    }
    let model = &manifest.model;
    if model.dim == 0 || model.n_vectors == 0 {
        return Err("模型包清单的 model 元信息无效（dim / nVectors）".to_string());
    }
    if !model.threshold.is_finite() || model.threshold < 0.0 {
        return Err("模型包清单的 model 阈值无效".to_string());
    }
    Ok(())
}

/// 相对路径安全校验：禁止绝对路径、盘符与 `..`
pub fn is_safe_relative_path(path: &str) -> bool {
    if path.is_empty() || path.contains(':') {
        return false;
    }
    let candidate = Path::new(path);
    if candidate.is_absolute() {
        return false;
    }
    let mut normal_count = 0usize;
    for component in candidate.components() {
        match component {
            Component::Normal(_) => normal_count += 1,
            _ => return false,
        }
    }
    normal_count > 0
}

/// 清单解析失败时给出可定位的错误信息：
/// - 若响应是后端接口的 `{code, msg}` 包装（例如未登录/接口不存在），直接展示接口提示
/// - 若响应是 HTML 网页，提示下载地址返回的不是 JSON
pub fn describe_manifest_parse_error(raw: &str, error: &serde_json::Error) -> String {
    let trimmed = raw.trim();
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(trimmed) {
        let code = value.get("code").and_then(|v| v.as_i64());
        let msg = value
            .get("msg")
            .or_else(|| value.get("message"))
            .and_then(|v| v.as_str());
        if let (Some(code), Some(msg)) = (code, msg) {
            return format!(
                "解析模型包清单失败：下载地址返回的是接口错误响应（code={code}，msg={msg}）；请确认清单地址指向已上传的 manifest.json（或设置环境变量 RE1999_RECOGNITION_MANIFEST_URL）"
            );
        }
    }
    if trimmed.starts_with('<') {
        return format!("解析模型包清单失败：下载地址返回了网页而不是模型包清单 JSON（{error}）");
    }
    format!("解析模型包清单失败：{error}")
}

/// 把清单中相对文件的地址解析为完整 URL
pub fn resolve_file_url(manifest_url: &str, file_url: &str) -> String {
    if file_url.starts_with("http://") || file_url.starts_with("https://") {
        return file_url.to_string();
    }
    let relative = file_url.trim_start_matches('/');
    match manifest_url.rfind('/') {
        Some(index) => format!("{}{}", &manifest_url[..=index], relative),
        None => format!("{manifest_url}/{relative}"),
    }
}
