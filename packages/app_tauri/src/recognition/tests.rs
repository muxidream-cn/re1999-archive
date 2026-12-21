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
use super::types::{RecognitionCandidate, RecognitionResult};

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
