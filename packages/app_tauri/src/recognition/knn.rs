//! kNN 判断器：复刻 `re1999-clf/src/retrieval/review_knn.py` 的 `ReviewKnn`。
//!
//! - 向量与标签：`review_model/review_embeddings.f32`（little-endian f32，按 `review_labels.json` 行顺序）+ `review_model/review_labels.json`
//! - 分组：按 `role_id` 稳定排序后分组，每个角色取与查询向量最相似样本的余弦
//! - 差异度 `diff = max(0, 1 - best_cosine)`，越小越像；阈值默认 0.178475
//! - 排序与同分：`best_cosine` 降序、`role_id` 升序（对应 numpy `lexsort` 口径）

use std::fs;
use std::path::Path;

use crate::recognition::config::round_dp;
use crate::recognition::types::{LabelEntry, ModelMeta, RecognitionCandidate};

/// 按角色分组取最大余弦的向量索引
pub struct KnnIndex {
    /// 按 role_id 稳定排序后的向量（行主序，`n_vectors × dim`，保留模型包原值不做归一化）
    vectors: Vec<f32>,
    /// 唯一角色 id（升序）
    roles: Vec<i64>,
    /// 每个角色在 `vectors` 中的起止行
    starts: Vec<usize>,
    ends: Vec<usize>,
    dim: usize,
    n_vectors: usize,
}

impl KnnIndex {
    /// 从模型包文件加载向量索引
    pub fn load(
        embeddings_path: &Path,
        labels_path: &Path,
        meta: &ModelMeta,
    ) -> Result<Self, String> {
        let labels_raw = fs::read_to_string(labels_path)
            .map_err(|e| format!("读取标签 {} 失败：{e}", labels_path.display()))?;
        let labels: Vec<LabelEntry> =
            serde_json::from_str(&labels_raw).map_err(|e| format!("解析标签失败：{e}"))?;
        if labels.is_empty() {
            return Err("标签文件为空".to_string());
        }
        if labels.len() != meta.n_vectors {
            return Err(format!(
                "标签数量 {} 与 model.nVectors {} 不一致",
                labels.len(),
                meta.n_vectors
            ));
        }
        if meta.dim == 0 {
            return Err("model.dim 无效".to_string());
        }

        let raw = fs::read(embeddings_path)
            .map_err(|e| format!("读取向量 {} 失败：{e}", embeddings_path.display()))?;
        let expected = meta.n_vectors * meta.dim * 4;
        if raw.len() != expected {
            return Err(format!(
                "向量文件大小 {} 与期望 {} 不一致（{} × {} × 4）",
                raw.len(),
                expected,
                meta.n_vectors,
                meta.dim
            ));
        }

        // 解析 little-endian f32
        let total = meta.n_vectors * meta.dim;
        let mut vectors = Vec::with_capacity(total);
        for chunk in raw.chunks_exact(4) {
            vectors.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
        }

        // 按 role_id 稳定排序（对应 numpy argsort(kind="stable")）
        let mut order: Vec<usize> = (0..labels.len()).collect();
        order.sort_by_key(|&index| labels[index].role_id);
        let mut sorted_vectors = Vec::with_capacity(total);
        let mut roles: Vec<i64> = Vec::new();
        let mut starts: Vec<usize> = Vec::new();
        let mut ends: Vec<usize> = Vec::new();
        for (new_row, old_row) in order.iter().enumerate() {
            let role_id = labels[*old_row].role_id;
            let base = *old_row * meta.dim;
            sorted_vectors.extend_from_slice(&vectors[base..base + meta.dim]);
            if roles.last() != Some(&role_id) {
                if let Some(last_end) = ends.last_mut() {
                    *last_end = new_row;
                }
                roles.push(role_id);
                starts.push(new_row);
                ends.push(new_row + 1);
            } else if let Some(last_end) = ends.last_mut() {
                *last_end = new_row + 1;
            }
        }

        Ok(Self {
            vectors: sorted_vectors,
            roles,
            starts,
            ends,
            dim: meta.dim,
            n_vectors: meta.n_vectors,
        })
    }

    /// 参与比对的向量数
    pub fn n_vectors(&self) -> usize {
        self.n_vectors
    }

    /// 角色数
    pub fn n_roles(&self) -> usize {
        self.roles.len()
    }

    /// 对查询向量排序，返回 Top-K 候选
    pub fn rank(&self, query: &[f32], top_k: usize, threshold: f32) -> Vec<RecognitionCandidate> {
        if query.len() != self.dim || top_k == 0 {
            return Vec::new();
        }
        let mut q = query.to_vec();
        let norm = q.iter().map(|v| v * v).sum::<f32>().sqrt();
        if norm > 0.0 {
            for value in &mut q {
                *value /= norm;
            }
        }

        let mut scored: Vec<(i64, f32, usize)> = Vec::with_capacity(self.roles.len());
        for (group, &role_id) in self.roles.iter().enumerate() {
            let start = self.starts[group];
            let end = self.ends[group];
            let mut sims: Vec<f32> = Vec::with_capacity(end - start);
            for row in start..end {
                let base = row * self.dim;
                let mut dot = 0f32;
                for d in 0..self.dim {
                    dot += self.vectors[base + d] * q[d];
                }
                sims.push(dot);
            }
            let mut best = f32::MIN;
            for &sim in &sims {
                if sim > best {
                    best = sim;
                }
            }
            let tie_count = sims
                .iter()
                .filter(|&&sim| (sim - best).abs() < 1e-9)
                .count();
            scored.push((role_id, best, tie_count.max(1)));
        }

        // best_cosine 降序；同分时 role_id 升序（numpy lexsort 口径）
        scored.sort_by(|a, b| {
            b.1.partial_cmp(&a.1)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(a.0.cmp(&b.0))
        });

        scored
            .into_iter()
            .take(top_k)
            .map(|(role_id, best, tie_count)| {
                let best_f64 = best as f64;
                let diff = (1.0 - best_f64).max(0.0);
                let similarity = round_dp((1.0 - diff).clamp(0.0, 1.0) * 100.0, 1) as f32;
                let confidence = if threshold > 0.0 {
                    round_dp((1.0 - diff / threshold as f64).clamp(0.0, 1.0) * 100.0, 1) as f32
                } else {
                    0.0
                };
                RecognitionCandidate {
                    role_id,
                    similarity_percent: similarity,
                    confidence_percent: confidence,
                    score_raw: round_dp(diff, 4) as f32,
                    tie_count,
                }
            })
            .collect()
    }
}
