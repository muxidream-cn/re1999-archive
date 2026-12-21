#!/usr/bin/env python3
"""导出角色识别基线结果，供 Rust 侧（`recognition::tests`）对拍。

必须在 re1999-clf 的 Python 虚拟环境中运行（依赖 torch / imgutils / onnxruntime / Pillow）：

    <re1999-clf 的 venv python> scripts/dump-recognition-baseline.py <图片...> \
        --out recognition-model-pack/recognition-baseline.json
    <re1999-clf 的 venv python> scripts/dump-recognition-baseline.py \
        --images-dir <图片目录> --out recognition-model-pack/recognition-baseline.json

输出结构（camelCase，与 Rust `RecognitionResult` 字段对齐；默认输出到已加入
`.gitignore` 的 `recognition-model-pack/` 目录）：
    {
      "generatedAt": "2026-01-01T00:00:00+00:00",
      "clfDir": "...",
      "threshold": 0.178475,
      "topK": 5,
      "samples": [
        {
          "name": "sample.png",
          "path": "E:/.../sample.png",
          "width": 1000,
          "height": 1000,
          "nHeads": 1,
          "threshold": 0.178475,
          "scoreType": "difference_lower_better",
          "wholeStatus": "head_crop",
          "wholeCandidates": [{ "roleId": 1, "similarityPercent": 94.0, "confidencePercent": 66.2, "scoreRaw": 0.06, "tieCount": 1 }],
          "heads": [{ "headIndex": 0, "bbox": [0.1, 0.2, 0.3, 0.25], "areaRatio": 0.075, "candidates": [...] }]
        }
      ]
    }
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

# 支持的图片扩展名（与 Rust 侧 IMAGE_EXTENSIONS 一致）
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"}

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
DEFAULT_CLF_DIR = (REPO_ROOT / "../../re1999-character-recognition/re1999-clf").resolve()
DEFAULT_OUT = REPO_ROOT / "recognition-model-pack" / "recognition-baseline.json"


def to_candidate(item: dict) -> dict:
    """把 re1999-clf 的候选字典（snake_case）转为 Rust 侧字段（camelCase）。"""
    confidence = item.get("confidence_percent")
    return {
        "roleId": int(item["role_id"]),
        "similarityPercent": float(item["similarity_percent"]),
        "confidencePercent": float(confidence) if confidence is not None else 0.0,
        "scoreRaw": float(item["score_raw"]),
        "tieCount": int(item.get("tie_count", 1)),
    }


def to_result(payload: dict) -> dict:
    """把 `RecognitionService.predict_image` 的返回值转为基线样本字段。"""
    heads = []
    for head in payload.get("heads", []):
        # predict_image 返回的是 HeadResult 数据类，需要先转成字典
        raw = head.to_dict() if hasattr(head, "to_dict") else head
        heads.append(
            {
                "headIndex": int(raw["head_index"]),
                "bbox": [float(v) for v in raw["bbox"]],
                "areaRatio": float(raw["area_ratio"]),
                "candidates": [to_candidate(c) for c in raw.get("candidates", [])],
            }
        )
    return {
        "width": int(payload["width"]),
        "height": int(payload["height"]),
        "nHeads": int(payload["n_heads"]),
        "threshold": float(payload["threshold"]),
        "scoreType": str(payload["score_type"]),
        "wholeStatus": str(payload["whole_status"]),
        "wholeCandidates": [to_candidate(c) for c in payload.get("whole_candidates", [])],
        "heads": heads,
    }


def collect_images(args: argparse.Namespace) -> list[Path]:
    """合并命令行图片路径与 --images-dir 下的图片。"""
    images = [Path(item) for item in args.images]
    if args.images_dir:
        directory = Path(args.images_dir)
        if not directory.is_dir():
            raise SystemExit(f"[baseline] 图片目录不存在: {directory}")
        images.extend(
            sorted(p for p in directory.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES)
        )
    return images


def main() -> int:
    parser = argparse.ArgumentParser(description="导出角色识别 Python 基线（供 Rust 对拍）")
    parser.add_argument("images", nargs="*", help="待导出基线的图片路径")
    parser.add_argument("--images-dir", help="批量加入该目录下的图片")
    parser.add_argument("--clf-dir", default=str(DEFAULT_CLF_DIR), help="re1999-clf 目录（默认 ../re1999-character-recognition/re1999-clf）")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="基线输出 JSON 路径（用 - 输出到 stdout）")
    parser.add_argument("--top-k", type=int, default=5, help="返回候选数（默认 5）")
    args = parser.parse_args()

    clf_dir = Path(args.clf_dir).resolve()
    if not (clf_dir / "src" / "api" / "service.py").is_file():
        print(f"[baseline] 找不到 re1999-clf 项目: {clf_dir}（可用 --clf-dir 指定）", file=sys.stderr)
        return 1

    images = collect_images(args)
    if not images:
        print("[baseline] 没有指定图片：请传入图片路径或 --images-dir", file=sys.stderr)
        return 1

    # 复用 re1999-clf 的识别服务（CCIP 编码 + head_detect_v2.0_s + review_model kNN）
    sys.path.insert(0, str(clf_dir))
    from src.api.service import RecognitionService  # noqa: E402  pylint: disable=import-outside-toplevel

    service = RecognitionService.get()
    samples = []
    for raw_path in images:
        image_path = raw_path.resolve()
        if not image_path.is_file():
            print(f"[baseline] 跳过不存在的图片: {image_path}", file=sys.stderr)
            continue
        payload = service.predict_image(image_path, top_k=args.top_k)
        sample = {"name": image_path.name, "path": str(image_path), **to_result(payload)}
        samples.append(sample)

        top_head = sample["heads"][0]["candidates"][0] if sample["heads"] and sample["heads"][0]["candidates"] else None
        top_whole = sample["wholeCandidates"][0] if sample["wholeCandidates"] else None
        head_text = f"role={top_head['roleId']} diff={top_head['scoreRaw']:.4f}" if top_head else "无候选"
        whole_text = f"role={top_whole['roleId']} diff={top_whole['scoreRaw']:.4f}" if top_whole else "无候选"
        # --out - 时只输出 JSON 到 stdout，进度日志改走 stderr，方便重定向
        log = (lambda message: print(message, file=sys.stderr)) if args.out == "-" else print
        log(
            f"[baseline] {sample['name']}: {sample['nHeads']} 个头，整图={sample['wholeStatus']}，"
            f"Top-1 头({head_text}) 整图({whole_text})"
        )

    if not samples:
        print("[baseline] 没有可导出的图片", file=sys.stderr)
        return 1

    output = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "clfDir": str(clf_dir),
        "threshold": samples[0]["threshold"],
        "topK": args.top_k,
        "samples": samples,
    }
    text = json.dumps(output, ensure_ascii=False, indent=2) + "\n"
    if args.out == "-":
        sys.stdout.write(text)
        return 0
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(text, encoding="utf-8")
    print(f"[baseline] 已导出 {len(samples)} 条样本: {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
