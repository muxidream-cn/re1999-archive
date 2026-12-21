//! 头部检测：复刻 `imgutils.detect.detect_heads`（`head_detect_v2.0_s` YOLO ONNX）的预处理与后处理。
//!
//! 参考实现（re1999-clf 的 venv 内 `imgutils`）：
//! - 预处理：原图直接 resize 到模型 `imgsz`（PIL 默认 BICUBIC，不做 letterbox），CHW float32 / 255
//! - 后处理：输出 [1, 4+类别数, N]，按每列最大类别分数 > 0.4 过滤，xywh→xyxy，IoU 阈值 0.7 的 NMS，
//!   坐标按 `x / new_w * old_w` 还原、截断到画布并四舍五入取整（ties-to-even）
//! - 裁剪：在检测框基础上按 pad 比例外扩（保留头发与肩部）

use image::imageops::{self, FilterType};
use image::RgbImage;
use ort::session::Session;
use ort::value::Tensor;

use crate::recognition::config::{
    HEAD_CONF_THRESHOLD, HEAD_IOU_THRESHOLD, PAD_BOTTOM_RATIO, PAD_TOP_RATIO, PAD_X_RATIO,
};

/// 头部检测框（原图像素坐标，x1/y1 为闭区间端点）
#[derive(Debug, Clone, Copy)]
pub struct HeadDetection {
    pub x0: i32,
    pub y0: i32,
    pub x1: i32,
    pub y1: i32,
}

impl HeadDetection {
    /// 框面积（整数像素面积，用于与原实现的面积降序排序保持一致）
    pub fn area(&self) -> i64 {
        (self.x1 - self.x0) as i64 * (self.y1 - self.y0) as i64
    }
}

/// 把 RGB 图像 resize 并编码为 CHW float32（0..1）
fn encode_resized(image: &RgbImage, width: u32, height: u32, filter: FilterType) -> Vec<f32> {
    let resized = imageops::resize(image, width, height, filter);
    let width_usize = width as usize;
    let plane = width_usize * height as usize;
    let mut data = vec![0f32; 3 * plane];
    for (x, y, pixel) in resized.enumerate_pixels() {
        let index = y as usize * width_usize + x as usize;
        data[index] = pixel[0] as f32 / 255.0;
        data[plane + index] = pixel[1] as f32 / 255.0;
        data[2 * plane + index] = pixel[2] as f32 / 255.0;
    }
    data
}

/// 头部检测，返回原图坐标下的检测框（未排序；调用方按面积降序）
pub fn detect_heads(
    session: &mut Session,
    image: &RgbImage,
    imgsz: (u32, u32),
) -> Result<Vec<HeadDetection>, String> {
    let (target_w, target_h) = imgsz;
    if target_w == 0 || target_h == 0 {
        return Err("头部检测输入尺寸无效".to_string());
    }

    let data = encode_resized(image, target_w, target_h, FilterType::CatmullRom);
    let input = Tensor::from_array(([1i64, 3, target_h as i64, target_w as i64], data))
        .map_err(|e| format!("构造头部检测输入失败：{e}"))?;
    let outputs = session
        .run(ort::inputs![input])
        .map_err(|e| format!("头部检测推理失败：{e}"))?;
    let (shape, output) = outputs[0]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("读取头部检测输出失败：{e}"))?;

    // 输出形状 [1, 4+类别数, 候选框数]
    let dims: Vec<i64> = shape.iter().copied().collect();
    if dims.len() != 3 || dims[0] != 1 || dims[1] < 5 || dims[2] <= 0 {
        return Err(format!("头部检测输出形状异常：{dims:?}"));
    }
    let rows = dims[1] as usize;
    let cols = dims[2] as usize;
    let classes = rows - 4;

    let mut boxes: Vec<[f32; 4]> = Vec::new();
    let mut scores: Vec<f32> = Vec::new();
    for col in 0..cols {
        let mut max_score = f32::MIN;
        for cls in 0..classes {
            let score = output[(4 + cls) * cols + col];
            if score > max_score {
                max_score = score;
            }
        }
        if max_score > HEAD_CONF_THRESHOLD {
            let cx = output[col];
            let cy = output[cols + col];
            let w = output[2 * cols + col];
            let h = output[3 * cols + col];
            boxes.push([cx - w / 2.0, cy - h / 2.0, cx + w / 2.0, cy + h / 2.0]);
            scores.push(max_score);
        }
    }
    if boxes.is_empty() {
        return Ok(Vec::new());
    }

    let old_w = image.width() as f32;
    let old_h = image.height() as f32;
    let keep = nms(&boxes, &scores, HEAD_IOU_THRESHOLD);
    let mut detections = Vec::with_capacity(keep.len());
    for index in keep {
        let b = boxes[index];
        detections.push(HeadDetection {
            x0: xy_postprocess(b[0], old_w, target_w as f32),
            y0: xy_postprocess(b[1], old_h, target_h as f32),
            x1: xy_postprocess(b[2], old_w, target_w as f32),
            y1: xy_postprocess(b[3], old_h, target_h as f32),
        });
    }
    Ok(detections)
}

/// 把预处理图坐标还原到原图（对应 imgutils `_xy_postprocess`）
fn xy_postprocess(value: f32, old_size: f32, new_size: f32) -> i32 {
    let scaled = value / new_size * old_size;
    // np.clip(x, 0, old_size).round()：clip 后四舍五入（ties-to-even）
    scaled.clamp(0.0, old_size).round_ties_even() as i32
}

/// 非极大值抑制（对应 imgutils `_yolo_nms`，面积按 +1 像素口径）
fn nms(boxes: &[[f32; 4]], scores: &[f32], iou_threshold: f32) -> Vec<usize> {
    let areas: Vec<f32> = boxes
        .iter()
        .map(|b| (b[2] - b[0] + 1.0) * (b[3] - b[1] + 1.0))
        .collect();
    let mut order: Vec<usize> = (0..boxes.len()).collect();
    // 分数降序；同分保持原顺序（稳定排序）
    order.sort_by(|&a, &b| {
        scores[b]
            .partial_cmp(&scores[a])
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut keep = Vec::new();
    let mut remaining = order;
    while let Some(&i) = remaining.first() {
        keep.push(i);
        let b_i = boxes[i];
        let mut next = Vec::with_capacity(remaining.len().saturating_sub(1));
        for &j in &remaining[1..] {
            let b_j = boxes[j];
            let xx1 = b_i[0].max(b_j[0]);
            let yy1 = b_i[1].max(b_j[1]);
            let xx2 = b_i[2].min(b_j[2]);
            let yy2 = b_i[3].min(b_j[3]);
            let w = (xx2 - xx1 + 1.0).max(0.0);
            let h = (yy2 - yy1 + 1.0).max(0.0);
            let inter = w * h;
            let iou = inter / (areas[i] + areas[j] - inter);
            if iou <= iou_threshold {
                next.push(j);
            }
        }
        remaining = next;
    }
    keep
}

/// 在头框基础上外扩裁出头像（对应 re1999-clf `HeadCropper._expand_crop`）
pub fn expand_crop(image: &RgbImage, det: &HeadDetection) -> RgbImage {
    let width = image.width() as i32;
    let height = image.height() as i32;
    let x0 = det.x0 as f32;
    let y0 = det.y0 as f32;
    let x1 = det.x1 as f32;
    let y1 = det.y1 as f32;
    let w = x1 - x0;
    let h = y1 - y0;

    let left = ((x0 - w * PAD_X_RATIO) as i32).max(0);
    let top = ((y0 - h * PAD_TOP_RATIO) as i32).max(0);
    let right = ((x1 + w * PAD_X_RATIO) as i32).min(width);
    let bottom = ((y1 + h * PAD_BOTTOM_RATIO) as i32).min(height);
    if right <= left || bottom <= top || width <= 0 || height <= 0 {
        return image.clone();
    }
    imageops::crop_imm(
        image,
        left as u32,
        top as u32,
        (right - left) as u32,
        (bottom - top) as u32,
    )
    .to_image()
}
