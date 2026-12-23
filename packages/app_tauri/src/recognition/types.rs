//! 角色识别相关的序列化类型（命令返回、事件、模型包清单与结果）。

use serde::{Deserialize, Serialize};

/// 模型包清单里的单个文件
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelManifestFile {
    /// 包内相对路径（也是安装后的相对路径）
    pub path: String,
    /// 下载地址（相对清单地址或完整 URL）
    pub url: String,
    /// 文件字节数
    pub bytes: u64,
    /// 文件 SHA256（小写十六进制）
    pub sha256: String,
}

/// 模型包清单（`manifest.json`）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelManifest {
    pub version: String,
    #[serde(default)]
    pub generated_at: Option<String>,
    #[serde(default)]
    pub total_bytes: Option<u64>,
    /// 模型元信息（清单内嵌的 `model` 字段）
    pub model: ModelMeta,
    pub files: Vec<ModelManifestFile>,
}

impl ModelManifest {
    /// 清单声明的文件总字节数（优先使用逐文件累加，避免被伪造的 totalBytes 误导）
    pub fn declared_total_bytes(&self) -> u64 {
        self.files.iter().map(|file| file.bytes).sum()
    }
}

/// 精简标签（review_labels.json 每条只读取 role_id，其余字段忽略）
#[derive(Debug, Clone, Deserialize)]
pub struct LabelEntry {
    pub role_id: i64,
}

/// 模型元信息（manifest.json 的 `model` 字段；重写清单时保留完整字段）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelMeta {
    pub dim: usize,
    pub n_vectors: usize,
    pub threshold: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encoder: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub built_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ccip_size: Option<u32>,
}

/// 已安装文件的校验状态（状态查询用）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledModelFile {
    pub path: String,
    pub bytes: u64,
    pub present: bool,
}

/// 本地已安装版本（`current` 或 `{version}/` 目录）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionInstalledVersion {
    pub version: String,
    pub size_bytes: u64,
    pub active: bool,
    /// 识别模型（`models/` 下文件）是否仍被其他本地版本引用
    pub model_shared: bool,
    /// 头部检测模型字节数
    pub head_model_bytes: u64,
    /// CCIP 特征模型字节数
    pub ccip_model_bytes: u64,
    /// 识别模型文件字节数合计
    pub model_bytes: u64,
    /// 向量与清单等非模型文件字节数合计
    pub vector_bytes: u64,
}

/// 模型资源状态（`get_recognition_model_status` 返回 / 安装命令返回）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionModelStatus {
    /// notInstalled / downloading / verifying / importing / ready / failed
    pub state: String,
    pub installed: bool,
    /// 当前生效版本（`current/manifest.json` 的 version）
    pub version: Option<String>,
    /// 进行中的安装/切换目标版本
    pub target_version: Option<String>,
    /// 当前使用的资源根目录
    pub resource_root: String,
    pub model_dir: Option<String>,
    pub current_file: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub files_completed: usize,
    pub files_total: usize,
    pub error: Option<String>,
    pub manifest_url: String,
    pub installed_files: Vec<InstalledModelFile>,
    /// 本地已安装版本（含 current 对应版本与其他版本目录）
    pub installed_versions: Vec<RecognitionInstalledVersion>,
}

/// 安装进度事件（事件名 `recognition-model-install`）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionModelEvent {
    pub state: String,
    /// 当前事件对应版本（安装/切换进行中为目标版本，结算时为当前生效版本）
    pub version: Option<String>,
    pub current_file: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub files_completed: usize,
    pub files_total: usize,
    pub error: Option<String>,
}

/// GitHub Release 资产（只保留版本列表需要的字段）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GithubReleaseAsset {
    pub name: String,
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub digest: Option<String>,
    #[serde(default)]
    pub browser_download_url: Option<String>,
}

/// GitHub Release 条目（Releases API 返回，缓存用）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GithubRelease {
    pub tag_name: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default)]
    pub html_url: Option<String>,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub assets: Vec<GithubReleaseAsset>,
}

/// Release 列表本地缓存文件结构（`.cache/releases.json`）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleasesCache {
    pub fetched_at: u64,
    pub releases: Vec<GithubRelease>,
}

/// 版本列表中的单个版本（合并 GitHub Release 与本地安装状态）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionVersionInfo {
    pub version: String,
    pub tag: String,
    pub name: String,
    pub published_at: Option<String>,
    pub html_url: Option<String>,
    pub prerelease: bool,
    pub latest: bool,
    pub installed: bool,
    pub active: bool,
    /// 识别模型是否仍被其他本地版本引用（已安装版本有效）
    pub model_shared: bool,
    /// 该版本头部检测模型字节数（已安装版本有效）
    pub head_model_bytes: u64,
    /// 该版本 CCIP 特征模型字节数（已安装版本有效）
    pub ccip_model_bytes: u64,
    /// 该版本识别模型文件字节数合计（已安装版本有效）
    pub model_bytes: u64,
    /// 该版本向量与清单等非模型文件字节数合计（已安装版本有效）
    pub vector_bytes: u64,
    /// Release 资产合计字节数（仅能统计 GitHub 资产，不含 HF 上的 ONNX）
    pub size_bytes: Option<u64>,
}

/// 版本管理弹窗所需的版本列表
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionVersionList {
    pub versions: Vec<RecognitionVersionInfo>,
    pub latest_version: Option<String>,
    pub active_version: Option<String>,
    /// 缓存/列表获取时间（Unix 秒）
    pub fetched_at: Option<u64>,
    pub from_cache: bool,
    pub warning: Option<String>,
}

/// 单个候选角色
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionCandidate {
    pub role_id: i64,
    pub similarity_percent: f32,
    pub confidence_percent: f32,
    pub score_raw: f32,
    pub tie_count: usize,
}

/// 本地推理运行时配置（仅影响线程数、候选数与阈值口径，不改变模型与向量文件）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RecognitionRuntimeConfig {
    /// ONNX intra-op 线程数（1–16，默认 4）
    pub intra_threads: usize,
    /// 每张图返回的候选数量（1–20，默认 5）
    pub top_k: usize,
    /// 自定义差异度阈值；None 表示使用模型清单阈值或内置默认值
    pub threshold: Option<f32>,
}

/// 单个已安装版本的运行时配置状态
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionRuntimeConfigVersion {
    pub version: String,
    pub active: bool,
    pub config: RecognitionRuntimeConfig,
    /// 该版本模型清单阈值（未声明时回退内置默认值）
    pub model_threshold: Option<f32>,
}

/// 角色识别运行时配置弹窗状态
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionRuntimeConfigState {
    /// 是否所有版本共用同一份配置
    pub shared: bool,
    pub shared_config: RecognitionRuntimeConfig,
    pub versions: Vec<RecognitionRuntimeConfigVersion>,
}

/// 单个头部框及其候选
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionHead {
    pub head_index: usize,
    /// 归一化 bbox：[x/W, y/H, w/W, h/H]
    pub bbox: [f32; 4],
    pub area_ratio: f32,
    pub candidates: Vec<RecognitionCandidate>,
}

/// 单张图片的识别结果
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionResult {
    pub width: u32,
    pub height: u32,
    pub n_heads: usize,
    pub threshold: f32,
    pub score_type: String,
    /// head_crop / multi_person / whole_image
    pub whole_status: String,
    pub whole_candidates: Vec<RecognitionCandidate>,
    pub heads: Vec<RecognitionHead>,
}

/// 目录扫描到的单张图片
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionScanImage {
    /// 图片绝对路径
    pub path: String,
    /// 相对于所选目录的路径（统一使用 `/` 分隔）
    pub rel_path: String,
}

/// 目录扫描结果
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionScanResult {
    /// 所选目录
    pub dir: String,
    /// 扫描到的图片列表（按相对路径排序）
    pub images: Vec<RecognitionScanImage>,
    /// 图片数量超过上限被截断
    pub truncated: bool,
}
