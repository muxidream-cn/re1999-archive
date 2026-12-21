// 从 re1999-clf 目录组装角色识别模型包（对齐 re1999-character-toolkit Release 的清单与命名）
//
// 产物结构（默认输出到 recognition-model-pack/，已加入 .gitignore）：
//   manifest.json                                             版本 + model 元信息 + 文件清单（path/url/bytes/sha256）
//   models/head_detect_v2.0_s/model.onnx                      头部检测 ONNX
//   models/ccip-caformer-24-randaug-pruned/model_feat.onnx    CCIP 特征 ONNX
//   review_model/review_embeddings.f32                        kNN 向量（little-endian f32，与 review_labels.json 同序）
//   review_model/review_labels.json                           精简标签（role_id / crop_id）
//
// 仅支持当前发布清单格式（版本号 + 内嵌 model 元信息 + 上述固定路径），不兼容旧命名。
//
// 清单口径与工具仓 scripts/build_model_pack.py 一致：
// - 清单的 model 字段内嵌模型元信息（不再单独打包 model_meta.json）
// - 两个 ONNX 指向 HuggingFace 镜像固定提交地址
// - 识别模型文件指向版本化 Release 资产（平铺资产名 review_embeddings.f32 / review_labels.json）
//
// 用法：
//   node scripts/build-recognition-model-pack.mjs
//   node scripts/build-recognition-model-pack.mjs --source <re1999-clf 目录> --out <输出目录> --version 0.1.0 --base-url <托管地址前缀>

import { createHash } from "node:crypto"
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, "..")

/** 默认模型包输出目录（相对仓库根） */
const DEFAULT_OUT = "recognition-model-pack"
/** 默认版本号（工具仓发布用语义化版本；本地测试可用 --version 覆盖） */
const DEFAULT_VERSION = "0.1.0"
/** 兜底阈值，与 re1999-clf configs/default.yaml / CCIP metrics.json 一致 */
const DEFAULT_THRESHOLD = 0.178475
/** 工具仓仓库标识（Release 资产地址前缀使用） */
const REPO_SLUG = "muxidream-cn/re1999-character-toolkit"
/** HuggingFace 镜像（与工具仓 scripts/fetch_models.py / build_model_pack.py 一致） */
const HF_ENDPOINT = "https://hf-mirror.com"

/** 上游 ONNX 模型（固定提交；路径与工具仓清单保持一致） */
const ONNX_MODELS = [
  {
    path: "models/head_detect_v2.0_s/model.onnx",
    repo: "deepghs/anime_head_detection",
    cacheRepo: "models--deepghs--anime_head_detection",
    commit: "06604feee81983792a57c21081e539c0ae229833",
    remotePath: "head_detect_v2.0_s/model.onnx",
  },
  {
    path: "models/ccip-caformer-24-randaug-pruned/model_feat.onnx",
    repo: "deepghs/ccip_onnx",
    cacheRepo: "models--deepghs--ccip_onnx",
    commit: "eb2acdd29af1703388d3d0c04221add322bc9110",
    remotePath: "ccip-caformer-24-randaug-pruned/model_feat.onnx",
  },
]

/** 识别模型文件：(包内相对路径, Release 平铺资产名) */
const REVIEW_FILES = [
  ["review_model/review_embeddings.f32", "review_embeddings.f32"],
  ["review_model/review_labels.json", "review_labels.json"],
]

/**
 * 输出错误信息并以非零码退出
 * @param message - 错误描述
 */
const fail = (message) => {
  console.error(`[recognition-model-pack] ❌ ${message}`)
  process.exit(1)
}

/**
 * 读取 --name value 形式的参数
 * @param argv - 进程参数（不含 node 与脚本路径）
 * @param name - 参数名（含 --）
 * @param fallback - 缺省值
 * @returns 参数取值或缺省值
 */
const parseArg = (argv, name, fallback) => {
  const index = argv.indexOf(name)
  if (index < 0) return fallback
  const value = argv[index + 1]
  if (!value || value.startsWith("--")) fail(`参数 ${name} 缺少取值`)
  return value
}

/**
 * 计算文件 SHA256（流式，避免大文件整读进内存）
 * @param filePath - 文件路径
 * @returns SHA256 十六进制字符串
 */
const sha256Of = (filePath) =>
  new Promise((resolveHash, rejectHash) => {
    const hash = createHash("sha256")
    const stream = createReadStream(filePath)
    stream.on("data", (chunk) => hash.update(chunk))
    stream.on("error", rejectHash)
    stream.on("end", () => resolveHash(hash.digest("hex")))
  })

/**
 * 在 HuggingFace 缓存目录中定位模型文件：优先固定 commit 的 snapshot，其次 refs/main，最后遍历 snapshots
 * @param clfDir - re1999-clf 目录
 * @param model - ONNX 模型配置
 * @returns 模型文件绝对路径
 */
const resolveModelFile = (clfDir, model) => {
  const repoRoot = join(clfDir, "hf_cache", "hub", model.cacheRepo)
  if (!existsSync(repoRoot)) {
    fail(`缺少 HuggingFace 缓存目录: ${relative(rootDir, repoRoot)}（请先在 re1999-clf 运行一次识别或 fetch_models 缓存模型）`)
  }
  const snapshotsDir = join(repoRoot, "snapshots")
  const pinned = join(snapshotsDir, model.commit, model.remotePath)
  if (existsSync(pinned)) return pinned

  const mainRef = join(repoRoot, "refs", "main")
  if (existsSync(mainRef)) {
    const commit = readFileSync(mainRef, "utf-8").trim()
    const candidate = join(snapshotsDir, commit, model.remotePath)
    if (existsSync(candidate)) return candidate
  }

  if (!existsSync(snapshotsDir)) fail(`缺少 snapshots 目录: ${relative(rootDir, snapshotsDir)}`)
  for (const name of readdirSync(snapshotsDir)) {
    const candidate = join(snapshotsDir, name, model.remotePath)
    if (existsSync(candidate)) return candidate
  }
  fail(`未在缓存中找到模型文件: ${model.repo}/${model.remotePath}`)
  return ""
}

/**
 * 定位 re1999-character-toolkit 的识别模型目录（固定为 artifacts/review_model）
 * @param clfDir - re1999-clf 目录
 * @param override - 命令行 --model-dir 指定的相对/绝对路径
 * @returns 识别模型目录绝对路径
 */
const resolveReviewDir = (clfDir, override) => {
  if (override) {
    const dir = resolve(clfDir, override)
    if (!existsSync(dir)) fail(`识别模型目录不存在: ${dir}`)
    return dir
  }
  const dir = join(clfDir, "artifacts", "review_model")
  if (existsSync(join(dir, "embeddings.npy")) && existsSync(join(dir, "labels.json"))) return dir
  fail(`缺少重训模型文件: artifacts/review_model 下的 embeddings.npy / labels.json`)
  return ""
}

/**
 * 读取差异度阈值：优先 configs/default.yaml，其次识别模型 metrics.json，最后常量
 * @param clfDir - re1999-clf 目录
 * @param reviewDir - 识别模型目录
 * @returns 差异度阈值
 */
const resolveThreshold = (clfDir, reviewDir) => {
  const yamlPath = join(clfDir, "configs", "default.yaml")
  if (existsSync(yamlPath)) {
    const matched = readFileSync(yamlPath, "utf-8").match(/threshold:\s*([0-9.]+)/)
    if (matched) return Number(matched[1])
  }
  const metricsPath = join(reviewDir, "metrics.json")
  if (existsSync(metricsPath)) {
    const metrics = JSON.parse(readFileSync(metricsPath, "utf-8"))
    if (typeof metrics.threshold === "number" && metrics.threshold > 0) return metrics.threshold
  }
  return DEFAULT_THRESHOLD
}

/**
 * 解析 .npy 文件头（magic + version + header dict）
 * @param buffer - npy 文件内容
 * @returns 解析出的 descr / fortranOrder / shape / dataOffset
 */
const parseNpyHeader = (buffer) => {
  if (buffer.subarray(0, 6).toString("latin1") !== "\x93NUMPY") fail("embeddings.npy 不是合法的 NPY 文件")
  const major = buffer[6]
  let headerStart = 10
  let headerLength = buffer.readUInt16LE(8)
  if (major >= 2) {
    headerStart = 12
    headerLength = buffer.readUInt32LE(8)
  }
  if (major > 3) fail(`不支持的 NPY 版本: ${major}.${buffer[7]}`)

  const headerText = buffer.subarray(headerStart, headerStart + headerLength).toString("latin1")
  const descrMatch = headerText.match(/'descr':\s*'([^']+)'/)
  const orderMatch = headerText.match(/'fortran_order':\s*(True|False)/)
  const shapeMatch = headerText.match(/'shape':\s*\(([^)]*)\)/)
  if (!descrMatch || !orderMatch || !shapeMatch) fail(`无法解析 NPY 文件头: ${headerText}`)

  const shape = shapeMatch[1]
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => Number(item))
  if (shape.length !== 2 || shape.some((n) => !Number.isInteger(n) || n <= 0)) {
    fail(`embeddings.npy 应为二维矩阵，实际 shape: (${shape.join(", ")})`)
  }
  return { descr: descrMatch[1], fortranOrder: orderMatch[1] === "True", shape, dataOffset: headerStart + headerLength }
}

/**
 * 把 .npy 中的向量转为 little-endian float32 的 C 顺序二进制
 * @param buffer - npy 文件内容
 * @returns 二进制内容与 rows / dim
 */
const convertEmbeddings = (buffer) => {
  const { descr, fortranOrder, shape, dataOffset } = parseNpyHeader(buffer)
  const [rows, dim] = shape
  if (fortranOrder) fail("embeddings.npy 为 Fortran 顺序，当前脚本只支持 C 顺序（请检查训练导出）")

  const elementSize = descr === "<f4" || descr === ">f4" || descr === "|f4" ? 4 : descr === "<f8" || descr === ">f8" ? 8 : 0
  if (!elementSize) fail(`不支持的 NPY 数据类型: ${descr}（只支持 float32/float64）`)

  const data = buffer.subarray(dataOffset)
  const expectedBytes = rows * dim * elementSize
  if (data.length < expectedBytes) fail(`embeddings.npy 数据截断：期望 ${expectedBytes} 字节，实际 ${data.length}`)

  const isLittleEndian = descr.startsWith("<") || descr.startsWith("|")
  // 已经是 little-endian float32：直接截取，避免重新拷贝/转换
  if (elementSize === 4 && isLittleEndian) {
    return { buffer: Buffer.from(data.subarray(0, expectedBytes)), rows, dim }
  }

  const out = Buffer.allocUnsafe(rows * dim * 4)
  const view = new DataView(data.buffer, data.byteOffset, expectedBytes)
  for (let i = 0; i < rows * dim; i += 1) {
    const value = elementSize === 4 ? view.getFloat32(i * 4, !isLittleEndian) : view.getFloat64(i * 8, !isLittleEndian)
    out.writeFloatLE(value, i * 4)
  }
  return { buffer: out, rows, dim }
}

const args = process.argv.slice(2)
const sourceDir = resolve(parseArg(args, "--source", resolve(rootDir, "../../re1999-character-recognition/re1999-clf")))
const outDir = resolve(parseArg(args, "--out", join(rootDir, DEFAULT_OUT)))

if (!existsSync(sourceDir)) fail(`re1999-clf 目录不存在: ${sourceDir}（可用 --source 指定）`)

const sourcePkgPath = join(sourceDir, "package.json")
const defaultVersion = existsSync(sourcePkgPath) ? JSON.parse(readFileSync(sourcePkgPath, "utf-8")).version : DEFAULT_VERSION
const version = parseArg(args, "--version", defaultVersion || DEFAULT_VERSION)
const tag = `v${version}`
const baseUrl = `${parseArg(args, "--base-url", `https://github.com/${REPO_SLUG}/releases/download/${tag}/`).replace(/\/+$/, "")}/`

const reviewDir = resolveReviewDir(sourceDir, parseArg(args, "--model-dir", ""))
const embeddingsPath = join(reviewDir, "embeddings.npy")
const labelsPath = join(reviewDir, "labels.json")
const metricsPath = join(reviewDir, "metrics.json")

console.log(`[recognition-model-pack] 模型来源: ${sourceDir}`)
console.log(`[recognition-model-pack] 识别模型目录: ${reviewDir}`)
console.log(`[recognition-model-pack] 输出目录: ${outDir}（版本 ${version}，tag ${tag}）`)

// 1. 读取并精简 labels（不打包本地的 role_name / crop_path / image_id，角色名只走实时接口）
const rawLabels = JSON.parse(readFileSync(labelsPath, "utf-8"))
if (!Array.isArray(rawLabels) || rawLabels.length === 0) fail("labels.json 为空或格式不正确")
const labels = rawLabels.map((item, index) => {
  if (typeof item.role_id !== "number" || typeof item.crop_id !== "number") {
    fail(`labels.json 第 ${index + 1} 条缺少 role_id / crop_id`)
  }
  return { role_id: item.role_id, crop_id: item.crop_id }
})

// 2. 转换向量为 little-endian float32 二进制
const { buffer: embeddingBuffer, rows, dim } = convertEmbeddings(readFileSync(embeddingsPath))
if (rows !== labels.length) fail(`embeddings 行数 ${rows} 与 labels 条数 ${labels.length} 不一致`)

const threshold = resolveThreshold(sourceDir, reviewDir)
const metrics = existsSync(metricsPath) ? JSON.parse(readFileSync(metricsPath, "utf-8")) : {}

const writeJson = (relPath, value, compact = false) => {
  const target = join(outDir, relPath)
  mkdirSync(dirname(target), { recursive: true })
  const text = compact ? JSON.stringify(value) : JSON.stringify(value, null, 2)
  writeFileSync(target, `${text}\n`, "utf-8")
}

const writeBinary = (relPath, buffer) => {
  const target = join(outDir, relPath)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, buffer)
}

const copyAsset = (sourcePath, relPath) => {
  const target = join(outDir, relPath)
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(sourcePath, target)
}

// 3. 产出模型包内容
for (const model of ONNX_MODELS) copyAsset(resolveModelFile(sourceDir, model), model.path)
writeBinary(REVIEW_FILES[0][0], embeddingBuffer)
writeJson(REVIEW_FILES[1][0], labels, true)

const modelMeta = {
  encoder: "ccip-caformer-24-randaug-pruned",
  dim,
  nVectors: rows,
  threshold,
  builtAt: metrics.built_at ?? metrics.builtAt ?? null,
  headModel: "head_detect_v2.0_s",
  ccipSize: 384,
}

// 4. 生成清单（path 为包内相对路径；ONNX 指向 HF 镜像固定提交，识别模型文件指向版本化 Release 资产）
const files = []
let totalBytes = 0
for (const model of ONNX_MODELS) {
  const absolute = join(outDir, model.path)
  const bytes = statSync(absolute).size
  const sha256 = await sha256Of(absolute)
  totalBytes += bytes
  files.push({
    path: model.path,
    url: `${HF_ENDPOINT}/${model.repo}/resolve/${model.commit}/${model.remotePath}`,
    bytes,
    sha256,
  })
  console.log(`  - ${model.path}  ${(bytes / 1024 / 1024).toFixed(2)} MB  sha256=${sha256.slice(0, 12)}…`)
}
for (const [relPath, assetName] of REVIEW_FILES) {
  const absolute = join(outDir, relPath)
  const bytes = statSync(absolute).size
  const sha256 = await sha256Of(absolute)
  totalBytes += bytes
  files.push({ path: relPath, url: `${baseUrl}${assetName}`, bytes, sha256 })
  console.log(`  - ${relPath}  ${(bytes / 1024 / 1024).toFixed(2)} MB  sha256=${sha256.slice(0, 12)}…`)
}

writeJson("manifest.json", {
  version,
  generatedAt: new Date().toISOString(),
  totalBytes,
  model: modelMeta,
  files,
})

console.log(`[recognition-model-pack] ✅ 模型包生成完成：${files.length} 个文件，共 ${(totalBytes / 1024 / 1024).toFixed(2)} MB`)
console.log(`[recognition-model-pack] 清单: ${join(outDir, "manifest.json")}`)
console.log(`[recognition-model-pack] 向量: ${rows} 条 × ${dim} 维，阈值 ${threshold}`)
