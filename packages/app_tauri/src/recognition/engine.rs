//! 推理引擎：把头部检测、裁剪、CCIP 编码与 kNN 判断串成一次完整识别。
//!
//! 与 `re1999-clf` 的 `RecognitionService.predict_image` 保持同一口径：
//! - 头部按面积降序编号
//! - 每个头外扩裁剪后编码，取 Top-K 候选
//! - 整图兜底：无头 → 整图 `whole_image`；单头 → 最大头外扩图 `head_crop`；
//!   多头 → 最大头外扩图 `multi_person`，整图候选单独返回
//!
//! 本模块不依赖 Tauri API，便于后续 Android 原生推理复用。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use image::ImageReader;
use ort::environment::Environment;
use ort::session::Session;

use crate::recognition::ccip::CcipEncoder;
use crate::recognition::config::{
    round_dp, CCIP_MODEL_PATH, EMBEDDINGS_PATH, HEAD_DEFAULT_IMGSZ, HEAD_MODEL_PATH, LABELS_PATH,
    MANIFEST_FILE_NAME,
};
use crate::recognition::detect::{detect_heads, expand_crop};
use crate::recognition::knn::KnnIndex;
use crate::recognition::types::{
    ModelManifest, RecognitionHead, RecognitionResult, RecognitionRuntimeConfig,
};

/// ONNX Runtime 进程级环境：每个进程只允许初始化一次
static ONNX_ENV: OnceLock<Environment> = OnceLock::new();
static ONNX_ENV_LOCK: Mutex<()> = Mutex::new(());

/// 获取进程级 ONNX Runtime 环境，多次加载引擎（如切换版本、资源目录变化）复用同一环境
fn onnx_env() -> Result<&'static Environment, String> {
    if let Some(env) = ONNX_ENV.get() {
        return Ok(env);
    }
    let _guard = match ONNX_ENV_LOCK.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    if let Some(env) = ONNX_ENV.get() {
        return Ok(env);
    }
    let env = ort::init()
        .with_name("re1999-recognition")
        .with_telemetry(false)
        .build()
        .map_err(|e| format!("初始化 ONNX Runtime 环境失败：{e}"))?;
    let _ = ONNX_ENV.set(env);
    ONNX_ENV
        .get()
        .ok_or_else(|| "初始化 ONNX Runtime 环境失败：环境未保存".to_string())
}

/// 推理引擎（进程内单例，模型常驻内存）
pub struct RecognitionEngine {
    /// 持有进程级 ONNX Runtime 环境引用，保证会话存活期间环境有效
    _env: &'static Environment,
    head_session: Session,
    head_imgsz: (u32, u32),
    ccip: CcipEncoder,
    knn: KnnIndex,
    threshold: f32,
    /// 默认返回候选数（运行时配置）
    top_k: usize,
}

impl RecognitionEngine {
    /// 从已安装的模型版本目录加载全部模型（使用默认运行时配置）
    // 仅测试路径使用，非测试构建下识别模块为私有模块，需显式豁免 dead_code
    #[allow(dead_code)]
    pub fn load(model_dir: &Path) -> Result<Self, String> {
        Self::load_with_config(model_dir, RecognitionRuntimeConfig::default())
    }

    /// 按指定运行时配置加载模型（线程数与阈值在会话创建时生效）
    pub fn load_with_config(
        model_dir: &Path,
        runtime: RecognitionRuntimeConfig,
    ) -> Result<Self, String> {
        let started = Instant::now();
        let runtime = runtime.normalized();
        let manifest_path = model_dir.join(MANIFEST_FILE_NAME);
        let manifest_raw = fs::read_to_string(&manifest_path)
            .map_err(|e| format!("读取模型包清单 {} 失败：{e}", manifest_path.display()))?;
        let manifest: ModelManifest =
            serde_json::from_str(&manifest_raw).map_err(|e| format!("解析模型包清单失败：{e}"))?;

        let find_file = |expected: &str| -> Result<PathBuf, String> {
            if manifest.files.iter().any(|file| file.path == expected) {
                Ok(model_dir.join(expected))
            } else {
                Err(format!("模型包缺少必要文件：{expected}"))
            }
        };
        let head_path = find_file(HEAD_MODEL_PATH)?;
        let ccip_path = find_file(CCIP_MODEL_PATH)?;
        let embeddings_path = find_file(EMBEDDINGS_PATH)?;
        let labels_path = find_file(LABELS_PATH)?;

        for path in [&head_path, &ccip_path, &embeddings_path, &labels_path] {
            if !path.is_file() {
                return Err(format!("模型文件缺失：{}", path.display()));
            }
        }

        let meta = manifest.model.clone();
        let manifest_threshold = if meta.threshold > 0.0 {
            Some(meta.threshold)
        } else {
            None
        };
        let threshold = runtime.effective_threshold(manifest_threshold);

        let env = onnx_env()?;
        let head_session = build_session(env, &head_path, runtime.intra_threads)?;
        let head_imgsz = head_session
            .metadata()
            .ok()
            .and_then(|metadata| metadata.custom("imgsz"))
            .and_then(|raw| parse_imgsz(&raw))
            .unwrap_or(HEAD_DEFAULT_IMGSZ);
        let ccip_session = build_session(env, &ccip_path, runtime.intra_threads)?;
        let knn = KnnIndex::load(&embeddings_path, &labels_path, &meta)?;

        log::info!(
            "[recognition] 引擎加载完成（{:.2}s）：向量={} 角色={} 阈值={}（{}） 线程={} TopK={} 头检测输入={}x{}",
            started.elapsed().as_secs_f32(),
            knn.n_vectors(),
            knn.n_roles(),
            threshold,
            if runtime.threshold.is_some() {
                "自定义"
            } else {
                "模型默认"
            },
            runtime.intra_threads,
            runtime.top_k,
            head_imgsz.0,
            head_imgsz.1
        );
        Ok(Self {
            _env: env,
            head_session,
            head_imgsz,
            ccip: CcipEncoder::new(ccip_session),
            knn,
            threshold,
            top_k: runtime.top_k,
        })
    }

    /// 当前引擎默认返回候选数
    pub fn top_k(&self) -> usize {
        self.top_k
    }

    /// 识别本地图片文件
    pub fn recognize_file(&mut self, image_path: &Path, top_k: usize) -> Result<RecognitionResult, String> {
        let started = Instant::now();
        let reader = ImageReader::open(image_path)
            .map_err(|e| format!("无法读取图片 {}：{e}", image_path.display()))?
            .with_guessed_format()
            .map_err(|e| format!("无法识别图片格式：{e}"))?;
        let decoded = reader.decode().map_err(|e| format!("图片解码失败：{e}"))?;
        // 对应 PIL Image.convert("RGB")：RGBA 等直接丢弃 alpha 通道
        let image = decoded.to_rgb8();
        if image.width() == 0 || image.height() == 0 {
            return Err("图片尺寸无效".to_string());
        }
        let top_k = top_k.max(1);

        // 1. 头部检测并按面积降序（稳定排序）
        let detect_started = Instant::now();
        let mut heads = detect_heads(&mut self.head_session, &image, self.head_imgsz)?;
        heads.sort_by(|a, b| b.area().cmp(&a.area()));
        let detect_elapsed = detect_started.elapsed().as_secs_f32();

        let width = image.width();
        let height = image.height();

        // 2. 整图兜底候选（对应 HeadCropper.crop 的状态）
        //    无头时才需要真正编码整图；有头时兜底裁图就是 heads[0] 的外扩裁图，
        //    在下方头部循环的第 0 次迭代里复用同一次编码，避免每张图白做一次 CCIP。
        let whole_status = if heads.is_empty() {
            "whole_image"
        } else if heads.len() > 1 {
            "multi_person"
        } else {
            "head_crop"
        };
        let mut whole_candidates = if heads.is_empty() {
            let whole_vec = self.ccip.encode(&image)?;
            self.knn.rank(&whole_vec, top_k, self.threshold)
        } else {
            Vec::new()
        };

        // 3. 逐个头：外扩裁剪 → CCIP 编码 → kNN 排序
        let mut result_heads: Vec<RecognitionHead> = Vec::with_capacity(heads.len());
        for (index, head) in heads.iter().enumerate() {
            let crop = expand_crop(&image, head);
            let vector = self.ccip.encode(&crop)?;
            let candidates = if index == 0 {
                // 第 0 个头（面积最大）与整图兜底候选是同一次编码：只算一次排序
                whole_candidates = self.knn.rank(&vector, top_k, self.threshold);
                whole_candidates.clone()
            } else {
                self.knn.rank(&vector, top_k, self.threshold)
            };
            let box_w = (head.x1 - head.x0) as f64;
            let box_h = (head.y1 - head.y0) as f64;
            let width_f = width as f64;
            let height_f = height as f64;
            let bbox = [
                round_dp(head.x0 as f64 / width_f, 5) as f32,
                round_dp(head.y0 as f64 / height_f, 5) as f32,
                round_dp(box_w / width_f, 5) as f32,
                round_dp(box_h / height_f, 5) as f32,
            ];
            let area_ratio = round_dp((box_w * box_h) / (width_f * height_f), 5) as f32;
            result_heads.push(RecognitionHead {
                head_index: index,
                bbox,
                area_ratio,
                candidates,
            });
        }

        let total_elapsed = started.elapsed().as_secs_f32();
        let top1 = result_heads
            .first()
            .and_then(|head| head.candidates.first())
            .map(|candidate| format!("role={} diff={:.4}", candidate.role_id, candidate.score_raw))
            .unwrap_or_else(|| "无头部".to_string());
        log::info!(
            "[recognition] 识别完成（{:.2}s，其中检测 {:.2}s）：{} 个头，{:.0}x{:.0}，Top-1 {}",
            total_elapsed,
            detect_elapsed,
            result_heads.len(),
            width,
            height,
            top1
        );

        Ok(RecognitionResult {
            width,
            height,
            n_heads: result_heads.len(),
            threshold: self.threshold,
            score_type: "difference_lower_better".to_string(),
            whole_status: whole_status.to_string(),
            whole_candidates,
            heads: result_heads,
        })
    }
}

/// 创建 ONNX 会话（按运行时配置限制 intra-op 线程数，控制 CPU 与内存占用）
fn build_session(env: &Environment, path: &Path, intra_threads: usize) -> Result<Session, String> {
    let mut builder = Session::builder(env).map_err(|e| format!("创建 ONNX 会话失败：{e}"))?;
    builder = builder
        .with_intra_threads(intra_threads)
        .map_err(|e| format!("设置 ONNX 线程数失败：{e}"))?;
    builder = builder
        .with_inter_threads(1)
        .map_err(|e| format!("设置 ONNX 线程数失败：{e}"))?;
    builder
        .commit_from_file(path)
        .map_err(|e| format!("加载模型 {} 失败：{e}", path.display()))
}

/// 解析模型自定义元数据 `imgsz`（形如 `[640, 640]`，返回 (宽, 高)）
fn parse_imgsz(raw: &str) -> Option<(u32, u32)> {
    let trimmed = raw.trim().trim_start_matches('[').trim_end_matches(']');
    let values: Vec<u32> = trimmed
        .split(',')
        .filter_map(|part| part.trim().parse::<u32>().ok())
        .collect();
    match values.as_slice() {
        [size] if *size > 0 => Some((*size, *size)),
        [width, height] if *width > 0 && *height > 0 => Some((*width, *height)),
        _ => None,
    }
}
