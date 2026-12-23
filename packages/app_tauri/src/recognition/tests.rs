//! 与 Python 基线对拍的测试（默认跳过，不阻塞常规 `cargo test`）。
//!
//! 1. 在 re1999-clf 的虚拟环境中导出基线：
//!    `python scripts/dump-recognition-baseline.py <图片...> --out recognition-model-pack/recognition-baseline.json`
//! 2. 设置环境变量后运行 `cargo test --lib recognition::tests`：
//!    - `RE1999_RECOGNITION_TEST_MODEL_DIR`：已安装模型目录（含 manifest.json 与全部模型文件，
//!      例如 `%LOCALAPPDATA%/com.muxidream.re1999archive/recognition/current`）
//!    - `RE1999_RECOGNITION_TEST_BASELINE`：基线 JSON 路径
//!    - 可选：`RE1999_RECOGNITION_TEST_DIFF_TOL` 差异度容差（默认 0.01）
//!    - 可选：`RE1999_RECOGNITION_TEST_TOP_K` 候选数（默认 5）
//!    - 可选：`RE1999_RECOGNITION_TEST_STRICT_TOP1=0` 时 Top-1 角色不一致只记录不失败

use std::env;
use std::path::Path;

use serde::Deserialize;

use super::engine::RecognitionEngine;
use super::runtime_config;
use super::types::{RecognitionCandidate, RecognitionResult, RecognitionRuntimeConfig};

/// 头框像素误差容差（x0/y0/x1/y1 各自独立取整，理论上最多 1px）
const BBOX_PIXEL_TOLERANCE: f32 = 1.5;

/// 基线文件结构（`scripts/dump-recognition-baseline.py` 产物）
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BaselineFile {
    samples: Vec<BaselineSample>,
}

/// 单条基线样本：`name` / `path` + 与 `RecognitionResult` 对齐的结果字段
#[derive(Debug, Deserialize)]
struct BaselineSample {
    name: String,
    path: String,
    #[serde(flatten)]
    result: RecognitionResult,
}

/// 读取环境变量，未设置或为空时返回 `None`
fn env_non_empty(key: &str) -> Option<String> {
    env::var(key)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

/// 比较候选列表：Top-1 角色与差异度误差断言，其余名次仅记录不一致
fn compare_candidates(
    sample: &str,
    label: &str,
    expected: &[RecognitionCandidate],
    actual: &[RecognitionCandidate],
    diff_tolerance: f64,
    strict_top1: bool,
    failures: &mut Vec<String>,
) {
    let Some(expected_top) = expected.first() else {
        return;
    };
    let Some(actual_top) = actual.first() else {
        failures.push(format!(
            "{sample} {label}: 没有候选（期望 Top-1 角色 #{}）",
            expected_top.role_id
        ));
        return;
    };

    if expected_top.role_id != actual_top.role_id {
        let message = format!(
            "{sample} {label}: Top-1 角色不一致（期望 #{} diff={:.4}，实际 #{} diff={:.4}）",
            expected_top.role_id, expected_top.score_raw, actual_top.role_id, actual_top.score_raw
        );
        if strict_top1 {
            failures.push(message);
        } else {
            println!("[recognition-baseline] ⚠ {message}");
        }
    }

    let delta = (expected_top.score_raw as f64 - actual_top.score_raw as f64).abs();
    if delta > diff_tolerance {
        failures.push(format!(
            "{sample} {label}: Top-1 差异度偏差 {delta:.4} 超过容差 {diff_tolerance:.4}（期望 {:.4}，实际 {:.4}）",
            expected_top.score_raw, actual_top.score_raw
        ));
    }

    if expected.len() != actual.len() {
        failures.push(format!(
            "{sample} {label}: 候选数量不一致（期望 {}，实际 {}）",
            expected.len(),
            actual.len()
        ));
    }
    for (rank, (expected_item, actual_item)) in expected.iter().zip(actual.iter()).enumerate().skip(1) {
        if expected_item.role_id != actual_item.role_id {
            println!(
                "[recognition-baseline] ℹ {sample} {label} 第 {} 名角色不同（期望 #{} diff={:.4}，实际 #{} diff={:.4}）",
                rank + 1,
                expected_item.role_id,
                expected_item.score_raw,
                actual_item.role_id,
                actual_item.score_raw
            );
        }
    }
}

/// 比较单张图片的完整结果
fn compare_sample(
    sample: &BaselineSample,
    actual: &RecognitionResult,
    diff_tolerance: f64,
    strict_top1: bool,
    failures: &mut Vec<String>,
) {
    let name = &sample.name;
    let expected = &sample.result;

    if actual.width != expected.width || actual.height != expected.height {
        failures.push(format!(
            "{name}: 图片尺寸不一致（期望 {}x{}，实际 {}x{}）",
            expected.width, expected.height, actual.width, actual.height
        ));
    }
    if actual.n_heads != expected.n_heads {
        failures.push(format!(
            "{name}: 头数量不一致（期望 {}，实际 {}）",
            expected.n_heads, actual.n_heads
        ));
        return;
    }
    if actual.whole_status != expected.whole_status {
        failures.push(format!(
            "{name}: wholeStatus 不一致（期望 {}，实际 {}）",
            expected.whole_status, actual.whole_status
        ));
    }

    compare_candidates(
        name,
        "整图",
        &expected.whole_candidates,
        &actual.whole_candidates,
        diff_tolerance,
        strict_top1,
        failures,
    );

    let width = expected.width as f32;
    let height = expected.height as f32;
    for (expected_head, actual_head) in expected.heads.iter().zip(actual.heads.iter()) {
        let label = format!("头部 {}", expected_head.head_index + 1);
        // bbox 归一化坐标还原为像素后比较左右/上下边界
        let expected_x0 = expected_head.bbox[0] * width;
        let expected_y0 = expected_head.bbox[1] * height;
        let expected_x1 = (expected_head.bbox[0] + expected_head.bbox[2]) * width;
        let expected_y1 = (expected_head.bbox[1] + expected_head.bbox[3]) * height;
        let actual_x0 = actual_head.bbox[0] * width;
        let actual_y0 = actual_head.bbox[1] * height;
        let actual_x1 = (actual_head.bbox[0] + actual_head.bbox[2]) * width;
        let actual_y1 = (actual_head.bbox[1] + actual_head.bbox[3]) * height;
        if (expected_x0 - actual_x0).abs() > BBOX_PIXEL_TOLERANCE
            || (expected_y0 - actual_y0).abs() > BBOX_PIXEL_TOLERANCE
            || (expected_x1 - actual_x1).abs() > BBOX_PIXEL_TOLERANCE
            || (expected_y1 - actual_y1).abs() > BBOX_PIXEL_TOLERANCE
        {
            failures.push(format!(
                "{name} {label}: bbox 误差超过 {BBOX_PIXEL_TOLERANCE}px（期望 {:?}，实际 {:?}）",
                expected_head.bbox, actual_head.bbox
            ));
        }
        compare_candidates(
            name,
            &label,
            &expected_head.candidates,
            &actual_head.candidates,
            diff_tolerance,
            strict_top1,
            failures,
        );
    }
}

#[test]
fn recognition_matches_python_baseline() {
    let (Some(model_dir), Some(baseline_path)) = (
        env_non_empty("RE1999_RECOGNITION_TEST_MODEL_DIR"),
        env_non_empty("RE1999_RECOGNITION_TEST_BASELINE"),
    ) else {
        println!(
            "[recognition-baseline] 未设置 RE1999_RECOGNITION_TEST_MODEL_DIR / RE1999_RECOGNITION_TEST_BASELINE，跳过对拍"
        );
        return;
    };

    let top_k: usize = env_non_empty("RE1999_RECOGNITION_TEST_TOP_K")
        .and_then(|value| value.parse().ok())
        .unwrap_or(5);
    let diff_tolerance: f64 = env_non_empty("RE1999_RECOGNITION_TEST_DIFF_TOL")
        .and_then(|value| value.parse().ok())
        .unwrap_or(0.01);
    let strict_top1 = env_non_empty("RE1999_RECOGNITION_TEST_STRICT_TOP1").map(|v| v != "0").unwrap_or(true);

    let raw = std::fs::read_to_string(&baseline_path)
        .unwrap_or_else(|e| panic!("读取基线文件 {baseline_path} 失败：{e}"));
    let baseline: BaselineFile =
        serde_json::from_str(&raw).unwrap_or_else(|e| panic!("解析基线文件 {baseline_path} 失败：{e}"));
    assert!(!baseline.samples.is_empty(), "基线文件没有样本");

    let mut engine = RecognitionEngine::load(Path::new(&model_dir))
        .unwrap_or_else(|e| panic!("加载模型目录 {model_dir} 失败：{e}"));

    let mut failures: Vec<String> = Vec::new();
    for sample in &baseline.samples {
        let actual = engine
            .recognize_file(Path::new(&sample.path), top_k)
            .unwrap_or_else(|e| panic!("识别 {} 失败：{e}", sample.name));
        compare_sample(sample, &actual, diff_tolerance, strict_top1, &mut failures);
    }

    if failures.is_empty() {
        println!(
            "[recognition-baseline] ✅ {} 条样本全部通过（差异度容差 {:.4}）",
            baseline.samples.len(),
            diff_tolerance
        );
        return;
    }
    panic!(
        "基线对拍存在 {} 项不一致：\n{}",
        failures.len(),
        failures.join("\n")
    );
}

/// 创建唯一的临时测试目录
fn test_temp_root(name: &str) -> std::path::PathBuf {
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("re1999-recognition-{name}-{unique}"));
    std::fs::create_dir_all(&dir).expect("创建临时测试目录失败");
    dir
}

/// 写入仅含版本与阈值的最小模型清单，用于版本目录发现
fn write_min_manifest(dir: &Path, version: &str, threshold: f32) {
    std::fs::create_dir_all(dir).expect("创建版本目录失败");
    let manifest = serde_json::json!({
        "version": version,
        "model": { "dim": 1, "nVectors": 1, "threshold": threshold },
        "files": []
    });
    std::fs::write(dir.join("manifest.json"), manifest.to_string()).expect("写入测试清单失败");
}

fn test_config(intra_threads: usize, top_k: usize, threshold: Option<f32>) -> RecognitionRuntimeConfig {
    RecognitionRuntimeConfig {
        intra_threads,
        top_k,
        threshold,
    }
}

#[test]
fn runtime_config_validation_and_normalization() {
    assert!(test_config(4, 5, None).validate().is_ok());
    assert!(test_config(1, 1, Some(0.001)).validate().is_ok());
    assert!(test_config(16, 20, Some(1.0)).validate().is_ok());
    assert!(test_config(0, 5, None).validate().is_err());
    assert!(test_config(17, 5, None).validate().is_err());
    assert!(test_config(4, 0, None).validate().is_err());
    assert!(test_config(4, 21, None).validate().is_err());
    assert!(test_config(4, 5, Some(0.0)).validate().is_err());
    assert!(test_config(4, 5, Some(1.5)).validate().is_err());
    assert!(test_config(4, 5, Some(f32::NAN)).validate().is_err());

    let normalized = test_config(99, 0, Some(9.0)).normalized();
    assert_eq!(normalized.intra_threads, 16);
    assert_eq!(normalized.top_k, 1);
    assert_eq!(normalized.threshold, None);

    let default_config = RecognitionRuntimeConfig::default();
    assert_eq!(default_config.intra_threads, 4);
    assert_eq!(default_config.top_k, 5);
    assert_eq!(default_config.effective_threshold(Some(0.2)), 0.2);
    assert!((default_config.effective_threshold(None) - 0.178475).abs() < 1e-6);
    assert_eq!(test_config(4, 5, Some(0.25)).effective_threshold(Some(0.2)), 0.25);
}

#[test]
fn runtime_config_shared_and_version_scope() {
    let root = test_temp_root("config-scope");
    write_min_manifest(&root.join("current"), "1.0.0", 0.3);
    write_min_manifest(&root.join("0.9.0"), "0.9.0", 0.2);

    let initial = runtime_config::collect_state(&root);
    assert!(initial.shared);
    assert_eq!(initial.shared_config.intra_threads, 4);
    assert_eq!(initial.versions.len(), 2);
    assert_eq!(initial.versions[0].version, "1.0.0");
    assert!(initial.versions[0].active);
    assert_eq!(initial.versions[0].model_threshold, Some(0.3));
    assert_eq!(initial.versions[1].model_threshold, Some(0.2));

    // 共用模式保存共享配置，所有版本展示相同配置
    let shared_config = test_config(8, 7, Some(0.25));
    runtime_config::save_config(&root, None, &shared_config).expect("保存共享配置失败");
    let shared_state = runtime_config::collect_state(&root);
    assert_eq!(shared_state.shared_config.intra_threads, 8);
    assert_eq!(shared_state.shared_config.top_k, 7);
    assert_eq!(shared_state.versions[0].config.threshold, Some(0.25));
    assert!(runtime_config::save_config(&root, Some("0.9.0"), &shared_config).is_err());

    // 关闭共用：为各版本初始化独立配置并复刻共享配置
    runtime_config::set_shared(&root, false).expect("关闭共用失败");
    let scoped = runtime_config::collect_state(&root);
    assert!(!scoped.shared);
    assert!(scoped
        .versions
        .iter()
        .all(|item| item.config.intra_threads == 8 && item.config.top_k == 7));
    assert!(runtime_config::version_runtime_config_path(&root.join("current")).is_file());
    assert!(runtime_config::version_runtime_config_path(&root.join("0.9.0")).is_file());

    // 版本独立保存互不影响
    let custom = test_config(2, 3, None);
    runtime_config::save_config(&root, Some("0.9.0"), &custom).expect("保存版本配置失败");
    let after_save = runtime_config::collect_state(&root);
    let active_item = after_save.versions.iter().find(|item| item.active).unwrap();
    let old_item = after_save.versions.iter().find(|item| item.version == "0.9.0").unwrap();
    assert_eq!(active_item.config.intra_threads, 8);
    assert_eq!(old_item.config.intra_threads, 2);
    assert_eq!(old_item.config.top_k, 3);

    // 非法配置拒绝写入
    assert!(runtime_config::save_config(&root, Some("0.9.0"), &test_config(0, 3, None)).is_err());

    // 开启共用后运行时统一读取共享配置，独立文件保留
    runtime_config::set_shared(&root, true).expect("开启共用失败");
    let resumed = runtime_config::collect_state(&root);
    assert!(resumed.shared);
    assert!(resumed.versions.iter().all(|item| item.config.intra_threads == 8));
    assert!(runtime_config::version_runtime_config_path(&root.join("0.9.0")).is_file());

    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn runtime_config_preserves_duplicate_version_config() {
    let root = test_temp_root("config-preserve");
    let source = root.join("legacy-version");
    let destination = root.join("current");
    std::fs::create_dir_all(&source).unwrap();
    std::fs::create_dir_all(&destination).unwrap();
    let custom = test_config(6, 9, Some(0.5));
    std::fs::write(
        runtime_config::version_runtime_config_path(&source),
        serde_json::to_string(&custom).unwrap(),
    )
    .unwrap();

    runtime_config::preserve_version_config(&source, &destination);
    let raw = std::fs::read_to_string(runtime_config::version_runtime_config_path(&destination)).unwrap();
    let copied: RecognitionRuntimeConfig = serde_json::from_str(&raw).unwrap();
    assert_eq!(copied.intra_threads, 6);
    assert_eq!(copied.top_k, 9);
    assert_eq!(copied.threshold, Some(0.5));

    // 目标目录已有配置时不覆盖
    let newer = test_config(3, 4, None);
    std::fs::write(
        runtime_config::version_runtime_config_path(&destination),
        serde_json::to_string(&newer).unwrap(),
    )
    .unwrap();
    runtime_config::preserve_version_config(&source, &destination);
    let raw = std::fs::read_to_string(runtime_config::version_runtime_config_path(&destination)).unwrap();
    let kept: RecognitionRuntimeConfig = serde_json::from_str(&raw).unwrap();
    assert_eq!(kept.intra_threads, 3);

    let _ = std::fs::remove_dir_all(&root);
}
