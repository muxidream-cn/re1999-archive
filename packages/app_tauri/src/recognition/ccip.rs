//! CCIP 角色特征编码：复刻 `imgutils.metrics.ccip` 的预处理与
//! re1999-clf `CCIPEncoder` 的输出归一化。
//!
//! 预处理（与 `imgutils.metrics.ccip._preprocess_image` 一致）：
//! - 直接 resize 到 384×384（PIL `Image.BILINEAR`，不保持比例）
//! - CHW float32 / 255，再按 CLIP mean/std 归一化
//! - 输出后再做 L2 归一化（re1999-clf 的 CCIPEncoder）

use image::imageops::{self, FilterType};
use image::RgbImage;
use ort::session::Session;
use ort::value::Tensor;

use crate::recognition::config::CCIP_INPUT_SIZE;

/// CLIP 归一化均值（与 imgutils `_normalize` 默认参数一致）
const MEAN: [f32; 3] = [0.48145466, 0.4578275, 0.40821073];
/// CLIP 归一化标准差（与 imgutils `_normalize` 默认参数一致）
const STD: [f32; 3] = [0.26862954, 0.26130258, 0.27577711];

/// CCIP 特征编码器（持有 ONNX 会话）
pub struct CcipEncoder {
    session: Session,
    size: u32,
}

impl CcipEncoder {
    pub fn new(session: Session) -> Self {
        Self {
            session,
            size: CCIP_INPUT_SIZE,
        }
    }

    /// 预处理：resize 384×384（BILINEAR）→ CHW /255 → CLIP 归一化
    fn preprocess(&self, image: &RgbImage) -> Vec<f32> {
        let size = self.size;
        let resized = imageops::resize(image, size, size, FilterType::Triangle);
        let plane = (size as usize) * (size as usize);
        let width = size as usize;
        let mut data = vec![0f32; 3 * plane];
        for (x, y, pixel) in resized.enumerate_pixels() {
            let index = y as usize * width + x as usize;
            for channel in 0..3 {
                let value = pixel[channel] as f32 / 255.0;
                data[channel * plane + index] = (value - MEAN[channel]) / STD[channel];
            }
        }
        data
    }

    /// 编码一张头像裁图，返回 L2 归一化后的特征向量（768 维）
    pub fn encode(&mut self, image: &RgbImage) -> Result<Vec<f32>, String> {
        let data = self.preprocess(image);
        let shape = [1i64, 3, self.size as i64, self.size as i64];
        let input = Tensor::from_array((shape, data)).map_err(|e| format!("构造 CCIP 输入失败：{e}"))?;
        let outputs = self
            .session
            .run(ort::inputs![input])
            .map_err(|e| format!("CCIP 推理失败：{e}"))?;
        let (shape, output) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("读取 CCIP 输出失败：{e}"))?;
        if output.is_empty() {
            return Err(format!("CCIP 输出为空，形状：{:?}", shape.iter().collect::<Vec<_>>()));
        }
        // 对齐 re1999-clf CCIPEncoder：输出后再做一次 L2 归一化
        let norm = output.iter().map(|v| v * v).sum::<f32>().sqrt();
        let scale = if norm > 0.0 { 1.0 / norm } else { 1.0 };
        Ok(output.iter().map(|v| *v * scale).collect())
    }
}
