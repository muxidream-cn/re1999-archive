//! 本地角色识别配置常量。
//!
//! 推理口径沿用 `re1999-clf` / `re1999-character-toolkit`（CCIP + head_detect_v2.0_s + review_model kNN），
//! 这些参数任一变化都会影响向量空间或判断口径，必须同步重新导出模型包。

/// 模型包清单地址：默认取工具仓最新 Release 的 manifest.json
/// （清单内嵌 model 元信息，ONNX 指向 HF 镜像固定提交，识别模型文件指向版本化 Release 资产）。
/// 测试时可用环境变量 `RE1999_RECOGNITION_MANIFEST_URL` 覆盖，指向临时地址或本地 HTTP 服务。
pub const RECOGNITION_MANIFEST_URL: &str =
    "https://github.com/muxidream-cn/re1999-character-toolkit/releases/latest/download/manifest.json";
/// 覆盖清单地址的环境变量名
pub const MANIFEST_URL_ENV: &str = "RE1999_RECOGNITION_MANIFEST_URL";

/// 固定工具仓：发布版本列表来自该仓库的 GitHub Releases
pub const RECOGNITION_REPO_SLUG: &str = "muxidream-cn/re1999-character-toolkit";
/// GitHub Releases 列表接口（一次请求获取全部版本与资产概要）
pub const RECOGNITION_RELEASES_API_URL: &str =
    "https://api.github.com/repos/muxidream-cn/re1999-character-toolkit/releases?per_page=30";
/// Release 列表缓存有效期（秒）：与前端 GitHub 列表缓存统一为 1 天，TTL 内打开管理弹窗不请求网络，点击刷新才重新获取
pub const RELEASES_CACHE_TTL_SECS: u64 = 24 * 60 * 60;

/// 应用数据目录下的识别资源目录名
pub const RECOGNITION_DIR_NAME: &str = "recognition";
/// 当前生效模型文件目录（引擎固定从此目录加载）
pub const CURRENT_DIR_NAME: &str = "current";
/// 下载暂存目录（其下按目标版本分目录）
pub const STAGING_DIR_NAME: &str = ".staging";
/// 版本列表缓存目录
pub const CACHE_DIR_NAME: &str = ".cache";
/// 版本列表缓存文件名
pub const RELEASES_CACHE_FILE_NAME: &str = "releases.json";
/// 模型包清单文件名（也是当前生效版本的对比清单）
pub const MANIFEST_FILE_NAME: &str = "manifest.json";
/// 保留目录名：不能作为版本号使用
pub const RESERVED_DIR_NAMES: &[&str] = &[CURRENT_DIR_NAME, STAGING_DIR_NAME, CACHE_DIR_NAME];

/// 构造指定版本的清单地址（GitHub Release 资产 `v{version}/manifest.json`）
pub fn version_manifest_url(version: &str) -> String {
    format!(
        "https://github.com/{RECOGNITION_REPO_SLUG}/releases/download/v{version}/manifest.json"
    )
}
/// 模型包内固定文件路径（与工具仓发布清单一致，不支持旧命名）
pub const HEAD_MODEL_PATH: &str = "models/head_detect_v2.0_s/model.onnx";
pub const CCIP_MODEL_PATH: &str = "models/ccip-caformer-24-randaug-pruned/model_feat.onnx";
pub const EMBEDDINGS_PATH: &str = "review_model/review_embeddings.f32";
pub const LABELS_PATH: &str = "review_model/review_labels.json";

/// 模型判断阈值（差异度，越小越像；与 `re1999-clf/configs/default.yaml` 一致）
pub const DEFAULT_THRESHOLD: f32 = 0.178475;
/// 默认返回候选数
pub const DEFAULT_TOP_K: usize = 5;
/// 候选数允许范围
pub const MIN_TOP_K: usize = 1;
pub const MAX_TOP_K: usize = 20;
/// 自定义阈值允许范围（差异度）
pub const MIN_CUSTOM_THRESHOLD: f32 = 0.001;
pub const MAX_CUSTOM_THRESHOLD: f32 = 1.0;
/// 运行时配置文件名（共享配置位于资源根目录，版本独立配置位于各自版本目录）
pub const RUNTIME_CONFIG_FILE_NAME: &str = "runtime-config.json";
/// 默认 ONNX Runtime intra-op 线程数
pub const DEFAULT_INTRA_THREADS: usize = 4;
/// ONNX Runtime intra-op 线程数允许范围
pub const MIN_INTRA_THREADS: usize = 1;
pub const MAX_INTRA_THREADS: usize = 16;
/// CCIP 输入尺寸
pub const CCIP_INPUT_SIZE: u32 = 384;
/// 头部检测置信度阈值（`imgutils.detect.detect_heads` 默认值）
pub const HEAD_CONF_THRESHOLD: f32 = 0.4;
/// 头部检测 NMS IoU 阈值（`imgutils.detect.detect_heads` 默认值）
pub const HEAD_IOU_THRESHOLD: f32 = 0.7;
/// 读取不到模型自定义元数据 `imgsz` 时的兜底输入尺寸（宽, 高）
pub const HEAD_DEFAULT_IMGSZ: (u32, u32) = (640, 640);
/// profile_head_crop 外扩比例（与 `re1999-clf/configs/default.yaml` 一致）
pub const PAD_X_RATIO: f32 = 0.35;
pub const PAD_TOP_RATIO: f32 = 0.35;
pub const PAD_BOTTOM_RATIO: f32 = 0.55;
/// 单张图片大小上限（超限直接拒绝，避免解码占用过多内存）
pub const MAX_IMAGE_BYTES: u64 = 100 * 1024 * 1024;
/// 允许识别的图片扩展名（小写）
pub const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp", "gif"];
/// 批量识别目录扫描上限（超出时截断并提示）
pub const MAX_SCAN_IMAGES: usize = 3000;

/// 当前生效的模型清单地址（环境变量优先于默认常量）
pub fn manifest_url() -> String {
    std::env::var(MANIFEST_URL_ENV)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| RECOGNITION_MANIFEST_URL.to_string())
}

/// 校验版本号：只允许安全字符且不能使用保留目录名（用于目录名与 Release tag）
pub fn is_valid_version_name(version: &str) -> bool {
    let value = version.trim();
    if value.is_empty() || value.len() > 64 {
        return false;
    }
    if RESERVED_DIR_NAMES.iter().any(|name| name.eq_ignore_ascii_case(value)) {
        return false;
    }
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphanumeric()) {
        return false;
    }
    chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// 按位数四舍五入（ties-to-even，贴近 Python `round` 的取整方式）
pub(crate) fn round_dp(value: f64, digits: i32) -> f64 {
    let factor = 10f64.powi(digits);
    (value * factor).round_ties_even() / factor
}
