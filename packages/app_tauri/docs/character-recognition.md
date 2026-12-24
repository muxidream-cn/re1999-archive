# 本地角色识别（桌面端与 Android 端）

Windows 桌面端与 Android 端的本地角色识别能力：首次使用时从 GitHub Releases 下载模型资源包，之后完全离线地对本地图片做头部检测、头像裁剪、CCIP 特征编码与 kNN 角色匹配。设置页「角色识别」分区可管理模型版本；桌面端还可配置文件资源文件夹，图片不上传，不改动现有壁纸库与角色数据。

Web 端已启用云端推理：整图上传 `mode=image` 到服务端 `/wallpaper/recognition`，返回头框与候选角色列表（不裁切、不新增客户端裁切 UI）。Android 端同时支持本地推理与云端整图推理，二者复用同一套 `src/recognition` 模块与命令；受 Android 分区存储限制，模型固定存放于应用私有目录，不支持自定义资源文件夹，批量识别以系统多选图片代替目录扫描。

## 目录与模块

| 路径 | 职责 |
| --- | --- |
| `src/recognition/config.rs` | 推理口径、目录常量、仓库与 Releases API 地址、版本清单 URL 构造、缓存 TTL |
| `src/recognition/types.rs` | 模型状态、已安装版本、版本列表、安装事件、清单、识别结果序列化类型 |
| `src/recognition/detect.rs` | 头部检测预处理、ONNX 推理、YOLO 后处理与 NMS、外扩裁剪（不依赖 Tauri） |
| `src/recognition/ccip.rs` | CCIP 预处理与特征编码（不依赖 Tauri） |
| `src/recognition/knn.rs` | 向量与标签加载、按角色取最大余弦、候选计算（不依赖 Tauri） |
| `src/recognition/engine.rs` | 推理引擎：从 `current/` 加载模型、整图兜底、头排序、计时日志（不依赖 Tauri） |
| `src/recognition/storage.rs` | 资源目录布局（`current/`、`{version}/`、`.staging/`、`.cache/`）、完整性校验、对比复用、本地切换与清理 |
| `src/recognition/releases.rs` | GitHub Releases 版本列表请求、内存外 `.cache/releases.json` 缓存、合并本地安装状态 |
| `src/recognition/model_store.rs` | 安装状态机、下载、进度事件、版本切换/删除、资源根目录管理与命令编排 |
| `src/recognition/mod.rs` | Tauri 命令注册与图片路径校验 |
| `src/recognition/tests.rs` | 与 Python 基线对拍的测试（默认跳过） |
| `scripts/build-recognition-model-pack.mjs` | 从 `re1999-clf` 组装可托管模型包与 `manifest.json` |
| `scripts/dump-recognition-baseline.py` | 用 `re1999-clf` Python 环境导出基线 JSON |

依赖（见 `Cargo.toml`）：`image`、`sha2`、复用 `reqwest`（stream）、`serde`/`serde_json`、`tokio`、`log` 为全平台依赖；`ort = "=2.0.0-rc.15"` 按目标分别声明，Android 端额外开启 `nnapi` feature 以匹配 `ort-sys` 提供的 Android 预编译库（`aarch64-linux-android`、`x86_64-linux-android`）。`lib.rs` 用 `#[cfg(any(desktop, target_os = "android"))] mod recognition;` 条件编译，并注册 `RecognitionManager` 状态与全部识别命令；`open_recognition_resource_folder` 在 Android 端返回不支持打开私有目录的提示。

## 模型包构建与托管

模型口径与工具仓 `re1999-character-toolkit` 的 Release 清单保持一致（固定版本号 + 固定提交）：

- 头检测：`deepghs/anime_head_detection` 的 `head_detect_v2.0_s/model.onnx`（固定 commit `06604f…`，约 42.5 MB）
- 特征编码：`deepghs/ccip_onnx` 的 `ccip-caformer-24-randaug-pruned/model_feat.onnx`（固定 commit `eb2acd…`，约 143.3 MB）
- 角色向量与标签：`artifacts/review_model/` 下的 `embeddings.npy` + `labels.json`

线上清单（默认下载源）：

```text
https://github.com/muxidream-cn/re1999-character-toolkit/releases/latest/download/manifest.json
```

清单由工具仓发布流水线生成并托管到 GitHub Releases：`version` 为语义化版本（如 `0.1.0`），内嵌 `model` 元信息，`files[].url` 指向 HuggingFace 镜像固定提交（ONNX）与本版本 tag 的 Release 资产（识别模型文件）。

本地组装模型包（默认输出到 `packages/app_server/recognition-model-pack/`，已加入 `.gitignore`）：

```bash
node scripts/build-recognition-model-pack.mjs
# 或显式指定来源与输出
node scripts/build-recognition-model-pack.mjs --source <re1999-clf 目录> --out <输出目录> --version 0.1.0 --base-url <托管地址前缀>
```

产物结构：

```text
recognition-model-pack/
├── manifest.json                                              # version + totalBytes + model + files[{path,url,bytes,sha256}]
├── models/head_detect_v2.0_s/model.onnx
├── models/ccip-caformer-24-randaug-pruned/model_feat.onnx
└── review_model/
    ├── review_embeddings.f32                                  # little-endian f32，与 review_labels.json 同序
    └── review_labels.json                                     # 精简为 [{role_id, crop_id}]
```

清单示例（`manifest.json`）：

```json
{
  "version": "0.1.0",
  "generatedAt": "2026-12-21T14:30:49.239Z",
  "totalBytes": 204912407,
  "model": {
    "encoder": "ccip-caformer-24-randaug-pruned",
    "dim": 768,
    "nVectors": 3249,
    "threshold": 0.178475,
    "builtAt": "2026-12-21T22:14:52",
    "headModel": "head_detect_v2.0_s",
    "ccipSize": 384
  },
  "files": [
    {
      "path": "models/head_detect_v2.0_s/model.onnx",
      "url": "https://hf-mirror.com/deepghs/anime_head_detection/resolve/06604feee81983792a57c21081e539c0ae229833/head_detect_v2.0_s/model.onnx",
      "bytes": 44585386,
      "sha256": "6679f9b7…"
    },
    {
      "path": "review_model/review_embeddings.f32",
      "url": "https://github.com/muxidream-cn/re1999-character-toolkit/releases/download/v0.1.0/review_embeddings.f32",
      "bytes": 9980928,
      "sha256": "b47f528d…"
    },
    {
      "path": "review_model/review_labels.json",
      "url": "https://github.com/muxidream-cn/re1999-character-toolkit/releases/download/v0.1.0/review_labels.json",
      "bytes": 97848,
      "sha256": "40e531ad…"
    }
  ]
}
```

说明：

- 清单的 `model` 字段内嵌模型元信息，不单独打包 `model_meta.json`；模型包内文件路径固定，不支持旧版命名。
- `review_labels.json` 只保留 `role_id` 与 `crop_id`；角色名只通过实时角色接口映射（`/role/info?type=all&field_type=all`），接口不可用或角色不存在时显示角色编号。
- 模型二进制不进 Git；清单地址在 `src/recognition/config.rs` 的 `RECOGNITION_MANIFEST_URL` 常量中配置（默认指向工具仓 `releases/latest/download/manifest.json`）；测试时可用环境变量 `RE1999_RECOGNITION_MANIFEST_URL` 覆盖，指向本地 HTTP 服务或临时地址。
- 不提供应用内本地导入入口。需要离线/手动安装时，把模型文件按下述结构放入资源根目录（默认 `%LOCALAPPDATA%\com.muxidream.re1999archive\recognition\`，可在设置页「角色识别 → 角色识别资源文件夹」查看或修改），二选一：
  - **作为当前生效模型**：放入 `{root}/current/`，放入后识别页即可直接识别（引擎只从 `current/` 加载）。
  - **作为可离线切换的其他版本**：新建 `{root}/<版本号>/`，文件夹名必须与 `manifest.json` 里的 `version` 完全一致（例如 `0.1.0`）。

  文件放置结构（文件相对路径固定，必须与清单 `files[].path` 完全一致）：

  ```text
  {root}/
  ├── current/                                     # 当前生效模型（引擎固定从此目录加载）
  │   ├── manifest.json                            # 模型清单
  │   ├── models/
  │   │   ├── head_detect_v2.0_s/model.onnx        # 头部检测模型
  │   │   └── ccip-caformer-24-randaug-pruned/model_feat.onnx   # CCIP 特征模型
  │   └── review_model/
  │       ├── review_embeddings.f32                # 角色向量库
  │       └── review_labels.json                   # 标签（仅 role_id 生效）
  └── 0.1.0/                                       # 其他版本目录：文件夹名 = manifest.version
      └── （结构同 current：manifest.json + models/... + review_model/...）
  ```

  放置说明：
  - 所有文件必须与清单声明的文件名、目录层级、字节数与 SHA256 完全一致；不能多出或缺少模型文件（`validate_manifest` 只认上述 4 个固定文件路径 + `manifest.json`）。
  - 放入 `<版本号>/` 后，设置页「角色识别 → 管理模型」（或重新打开弹窗/刷新列表）会把该目录合并显示为「本地已安装」；切换时先完整校验大小与 SHA256，全部通过才离线切换，校验失败会清理该目录并改为在线下载。
  - 放入 `current/` 后状态查询只检查文件是否存在且大小一致；若引擎已加载旧模型，修改文件后可切换一次版本或重新打开应用触发引擎缓存失效。
- 资源目录内旧版 `models/<version>/` 与 `active.json` 不再读取，也不自动迁移；升级后需重新下载，或按上面的放置结构把模型文件复制到 `current/` 或 `<版本号>/`。

## 资源目录与版本管理

资源根目录默认是 `app_local_data_dir()/recognition/`（`%LOCALAPPDATA%\com.muxidream.re1999archive\recognition`），可在设置页「角色识别 → 角色识别资源文件夹」中修改，修改立即生效并切换识别资源根目录：

```text
{root}/
├── current/                        当前生效模型（引擎固定从此目录加载）
│   ├── manifest.json               对比清单：version / generatedAt / totalBytes / model / files[path,url,bytes,sha256]
│   ├── models/head_detect_v2.0_s/model.onnx
│   ├── models/ccip-caformer-24-randaug-pruned/model_feat.onnx
│   └── review_model/review_embeddings.f32、review_labels.json
├── {version}/                      其他已安装版本（结构同 current，可离线切回，可删除）
├── .staging/{version}/             下载暂存（取消/失败重试时复用已校验文件）
└── .cache/releases.json            Release 列表缓存（带 fetchedAt，TTL 约 10 分钟）
```

- 版本列表：固定工具仓 `muxidream-cn/re1999-character-toolkit`，`list_recognition_versions(refresh)` 请求 `https://api.github.com/repos/muxidream-cn/re1999-character-toolkit/releases?per_page=30`（与内存/磁盘缓存配合，TTL 内不重复请求；仅 `refresh=true` 或缓存过期时请求一次），过滤 draft、按发布时间倒序、取首个非预发布为最新版本，并合并本地 `installed` / `active` 标记；该命令不请求任何版本的 `manifest.json`。列表请求失败时有缓存则返回缓存并带 `warning`。
- 安装/切换（`install_recognition_models` / `apply_recognition_version(version)`）共用统一流程：
  1. 校验版本号仅含安全字符且不为 `current`、`.staging`、`.cache` 等保留名。
  2. 当前 `current/manifest.json` 已是目标版本且文件完整：0 网络请求直接返回。
  3. 本地 `{version}/` 存在清单且所有文件大小与 SHA256 校验通过：本地切换（旧 `current` 改名为旧版本号目录，目标目录改名为 `current`，失败回滚），0 网络请求；校验失败则清理该目录重新获取清单。
  4. 否则只请求一次该版本清单 `https://github.com/muxidream-cn/re1999-character-toolkit/releases/download/v{version}/manifest.json`；识别页首次下载（`install_recognition_models`）只请求一次最新清单 `releases/latest/download/manifest.json`（可用 `RE1999_RECOGNITION_MANIFEST_URL` 覆盖）。
  5. 逐文件决定来源：`.staging/{version}/{path}` 已校验则复用；否则在 `current/` 与各本地版本目录按路径查找大小与 SHA256 一致的文件，命中则优先硬链接（失败回退复制），不下载；都未命中才流式下载并边写边算 SHA256。
  6. 全部通过后把旧 `current` 改名为旧版本号目录保留，暂存目录提升为 `current`（失败回滚旧 `current`），清理 `.staging` 并清空推理引擎缓存。
- Windows 目录替换注意：改名/替换 `current/` 前会先清空推理引擎缓存并等待进行中的识别结束（关闭 ONNX 会话持有的模型文件句柄）；目录改名对“拒绝访问/共享冲突”做短时重试；若暂存目录改名为 `current` 仍被占用拒绝（如杀毒扫描、硬链接目标被映射），会回退为逐文件复制写入 `current`（日志记录 `[recognition] 回退为逐文件复制写入 current`）；安装/切换期间拒绝重新加载旧引擎，避免再次占用 `current/`。
- 请求次数约束：打开版本管理弹窗最多 1 次 Releases API（TTL 内 0 次）；本地完整版本切换 0 次网络；未安装版本切换 1 次版本清单请求 + 仅变化文件下载；取消/重试复用已校验暂存文件。
- 删除：`remove_recognition_version(version)` 支持删除任意已安装版本（含当前生效版本 `current/`；删除当前版本后会变为未安装状态，需切换到其他本地版本或重新下载），同时清理该版本在 `.staging/` 下的暂存；`remove_recognition_models` 清空 `current/`、全部版本目录与 `.staging/`（保留 `.cache`）。
- 删除引用判断：每个已安装版本的 `modelShared` 表示其识别模型文件（`models/` 下头部检测与 CCIP 模型）是否仍被其他本地版本引用（按清单中相同路径、字节数与 SHA256 且文件存在判定），`headModelBytes` / `ccipModelBytes` / `modelBytes` / `vectorBytes` 分别统计头部检测模型、CCIP 模型、识别模型合计与向量/清单文件占用（已安装版本在版本卡片上直接展示前两者与向量占用）。弹窗中所有已安装版本（含当前使用）右侧都显示删除按钮：`modelShared=true` 时只移除该版本目录/清单与向量文件（识别模型由其他版本的硬链接保留），删除后提示“仅删除了该版本的向量文件”；`modelShared=false` 时是最后一个使用该模型的版本，需二次确认“全删（含模型）”，确认后连同识别模型数据一起删除。
- 事件：事件名 `recognition-model-install`，约 200ms 节流上报状态、当前版本（进行中为目标版本）、当前文件、已下载/总字节、文件计数与错误。
- 状态机：`notInstalled` / `downloading` / `verifying` / `importing` / `ready` / `failed`；`RecognitionModelStatus.version` 始终表示当前生效版本，`targetVersion` 表示进行中的目标版本，`installedVersions` 列出本地已安装版本；支持取消（保留已校验文件，旧 `current` 继续可用）、失败重试。单安装任务互斥。
- 资源根目录命令：`get_recognition_default_resource_path`、`set_recognition_resource_root`（安装中拒绝；空值回退默认）、`open_recognition_resource_folder`（canonicalize 后用 `tauri_plugin_opener` 打开）。
- 完整命令：`get_recognition_model_status`、`install_recognition_models`、`list_recognition_versions`、`apply_recognition_version`、`remove_recognition_version`、`cancel_recognition_model_install`、`remove_recognition_models`、`get_recognition_default_resource_path`、`set_recognition_resource_root`、`open_recognition_resource_folder`、`recognize_local_image`、`get_recognition_runtime_configs`、`set_recognition_runtime_config_shared`、`save_recognition_runtime_config`。
- 运行时配置（`runtime_config.rs`）：仅影响推理线程数、Top-K 与阈值口径，不修改已下载模型与向量数据，无需重新下载。
  - 共享配置：资源根目录 `{root}/runtime-config.json`，结构 `{ "shared": true, "sharedConfig": { "intraThreads": 4, "topK": 5, "threshold": null } }`；默认 `shared = true`，所有版本共用 `sharedConfig`。
  - 版本配置：`{root}/current/runtime-config.json` 或 `{root}/{version}/runtime-config.json`，内容为单个 `RecognitionRuntimeConfig`；切换版本时随目录迁移，清理重复版本目录时会保留目标目录缺失的独立配置；“清空模型”保留根目录共享配置。
  - 关闭共用时，为缺少独立配置文件的已安装版本复制当前共享配置作为初始值，已有独立配置不覆盖；开启共用时保留独立文件，运行时只读取共享配置。
  - 有效值范围：`intraThreads` 1–16（默认 4）、`topK` 1–20（默认 5）、`threshold` 0.001–1 或 `null`；`threshold = null` 时优先级为模型清单 `model.threshold` → 内置 `DEFAULT_THRESHOLD`。
  - 写入采用临时文件 + 改名，读取损坏配置记录警告并回退默认值；模型安装/切换期间拒绝写入；保存或切换共用开关后清空引擎缓存，下次识别按新配置重建 ONNX 会话（线程数在会话创建时生效）。
  - 前端入口：设置页角色识别区与角色识别页右上角「推理配置」弹窗；按已安装版本号 Tabs 切换，共用模式锁定 Tab 切换并提示。
- 安全校验：清单文件路径只允许相对路径（拒绝 `..`、盘符与绝对路径）并校验 SHA256 格式、必要文件与 `model` 字段；版本号用于目录名前校验字符与保留名；图片只接受来自文件选择框或拖放事件的本地路径，校验扩展名、非空与 ≤100 MB。

## 推理口径（与 Python 逐项对齐）

1. **解码**：读取本地图片为 RGB；RGBA 直接丢弃 alpha（对应 PIL `convert("RGB")`）。
2. **头检测**（输入名 `images`、输出名 `output0`）：
   - 预处理：RGB 直接 resize 到模型自定义元数据 `imgsz`（读不到按 640×640；对应 imgutils 默认，不做 letterbox），PIL 默认 BICUBIC → Rust `FilterType::CatmullRom`；CHW float32 除以 255。
   - 后处理：输出形状 `(4+类别数, N)`，按每列最大类别分数 > 0.4 过滤，xywh 转 xyxy，NMS IoU 阈值 0.7（`area = (x2-x1+1)*(y2-y1+1)`），坐标按 `x / new * old` 还原、截断到画布并四舍五入取整（ties-to-even）。
3. **排序与裁剪**：头按 bbox 面积降序编号；归一化 bbox 为 `[x/W, y/H, w/W, h/H]`；按 `pad_x=0.35`、`pad_top=0.35`、`pad_bottom=0.55` 外扩并截断到画布（`int()` 取整截断），裁出头像。
   - 整图兜底：无头 → `whole_image`（整图）；单头 → `head_crop`（该头外扩图）；多头 → `multi_person`（最大头外扩图），同时返回整图候选 `wholeCandidates`（对应 Python `predict_image`）。
4. **CCIP 编码**（输入名 `input`、输出名 `output`）：RGB 直接 resize（不保持比例）到 384×384，PIL `Image.BILINEAR` → Rust `FilterType::Triangle`；CHW float32 除以 255，按 CLIP 均值 `[0.48145466, 0.4578275, 0.40821073]` 与标准差 `[0.26862954, 0.26130258, 0.27577711]` 归一化；输出 768 维向量后做 L2 归一化。
5. **kNN 比对**：加载 `review_model/review_embeddings.f32` 与 `review_model/review_labels.json`（按 `role_id` 稳定排序分组）；查询向量 L2 归一化后与存储向量（保持模型包原值不归一化）点积；每个角色取最大余弦；`diff = max(0, 1 - bestCosine)`；按（`bestCosine` 降序，`role_id` 升序）取 Top-K（默认 5）。
   - 输出：`roleId`、`similarityPercent = round((1-diff)*100, 1)`、`confidencePercent = round(clamp(1-diff/threshold, 0, 1)*100, 1)`、`scoreRaw = round(diff, 4)`、`tieCount`（组内与最大值差 < 1e-9 的样本数）。
6. **阈值**：默认 `0.178475`（与 `configs/default.yaml`、CCIP `metrics.json` 一致），可被运行时配置 `threshold` 或清单 `model.threshold` 覆盖（用户自定义优先）。
7. **运行时**：ONNX Runtime 线程数默认 intra=4 / inter=1（对齐 Python 侧 4 线程），intra 可由运行时配置在 1–16 调整，修改后下次加载引擎生效；`recognize_local_image` 未显式传 `top_k` 时使用运行时配置 `topK`；识别在 `spawn_blocking` 中串行执行，引擎惰性加载、常驻内存（首次加载约数秒）。

### 参数一览（`config.rs`）

| 常量 | 值 | 说明 |
| --- | --- | --- |
| `DEFAULT_THRESHOLD` | `0.178475` | 差异度阈值（越小越像；可被运行时配置或清单阈值覆盖） |
| `DEFAULT_TOP_K` | `5` | 默认候选数（命令入参或运行时配置可覆盖，范围 1–20） |
| `CCIP_INPUT_SIZE` | `384` | CCIP 输入尺寸 |
| `HEAD_CONF_THRESHOLD` | `0.4` | 头检测置信度阈值 |
| `HEAD_IOU_THRESHOLD` | `0.7` | 头检测 NMS IoU 阈值 |
| `HEAD_DEFAULT_IMGSZ` | `(640, 640)` | 读不到模型元数据 `imgsz` 时的兜底尺寸 |
| `PAD_X_RATIO` / `PAD_TOP_RATIO` / `PAD_BOTTOM_RATIO` | `0.35` / `0.35` / `0.55` | 头部外扩裁剪比例 |
| `DEFAULT_INTRA_THREADS` | `4` | ONNX Runtime intra-op 线程数默认值（可运行配置 1–16；inter 固定 1） |
| `MAX_IMAGE_BYTES` | `100 MB` | 单张图片大小上限 |
| `IMAGE_EXTENSIONS` | `png jpg jpeg webp bmp gif` | 允许的图片扩展名 |

任一参数变化都会改变向量空间或判断口径，必须同步重新导出模型包并重跑基线对拍。

## 基线对拍与验证

1. 用 `re1999-clf` 的 Python 环境导出基线（覆盖立绘、多角色场景、无脸图等样本）：

   ```bash
   <re1999-clf venv python> scripts/dump-recognition-baseline.py <图片...> \
       --out packages/app_server/recognition-model-pack/recognition-baseline.json
   ```

2. 在 Windows 上先安装一次模型（识别页下载或设置页版本管理），模型目录一般为
   `%LOCALAPPDATA%\com.muxidream.re1999archive\recognition\current`（当前发布版本为 `0.1.0`）；
   也可直接指向本地组装包 `packages/app_server/recognition-model-pack` 做测试。

3. 运行 Rust 对拍测试（未设置环境变量时自动跳过）：

   ```powershell
   $env:RE1999_RECOGNITION_TEST_MODEL_DIR = "$env:LOCALAPPDATA\com.muxidream.re1999archive\recognition\current"
   $env:RE1999_RECOGNITION_TEST_BASELINE = "packages/app_server/recognition-model-pack/recognition-baseline.json"
   cargo test --manifest-path packages/app_tauri/Cargo.toml --lib recognition::tests -- --nocapture
   ```

   断言项：头数量一致、`wholeStatus` 一致、bbox 边界误差 ≤ 1.5px、Top-1 角色一致、Top-1 差异度误差 ≤ 0.01（可用 `RE1999_RECOGNITION_TEST_DIFF_TOL` 校准）；其余名次不一致只记录。`RE1999_RECOGNITION_TEST_STRICT_TOP1=0` 可让 Top-1 不一致降级为日志。

4. 静态检查：

   ```bash
   pnpm -F app_tauri check
   pnpm check
   pnpm -F app_windows check:type
   pnpm -F app_web check:type
   ```

   （`check:type` 会带出 `app_core` 中 `useSelect.ts` / `useSelectStore.ts` 的既有类型错误，与本功能无关。）

5. 手动冒烟：`pnpm dev:desktop`，依次验证未安装引导 → 识别页首次下载 → 选图/拖入识别 → 头框叠加与候选/实时角色名展示 → 设置页「角色识别」资源文件夹（选择/打开/重置/修改后刷新状态）与「管理模型」版本列表（缓存、刷新、切换、更新、删除、进度与取消）→ 删除模型后状态与缓存复位。

## 服务端向量自动更新（app_server）

- 服务端默认模型目录为 `packages/app_server/recognition-model-pack/`（由 `RECOGNITION_MODEL_DIR` 覆盖，相对路径按启动目录解析）；目录需可写且持久化，不能放在发布覆盖的产物目录里。
- 服务端仅自动更新向量文件（`review_model/review_embeddings.f32`、`review_model/review_labels.json`）及清单中的版本/阈值/元信息，不自动更新 ONNX 模型；远端 `encoder`、`headModel`、`ccipSize`、`dim` 或 ONNX 文件哈希任一变化视为不兼容，跳过更新并立即邮件提醒管理员（同一版本不重复提醒）。
- 本机模型目录缺少 `manifest.json` 时会在首次检查（启动 30 秒后或管理接口触发）自动引导初始化：缺失的 ONNX 模型与向量文件按远端清单自动下载（ONNX 使用清单内的 hf-mirror 地址，向量支持 `RECOGNITION_UPDATE_ASSET_BASE_URL` 镜像），校验字节数与 SHA256 后写入清单；已存在但大小/SHA256 与远端清单不一致的文件不会被覆盖，直接按不兼容处理、停止重试并邮件提醒管理员（同一版本不重复提醒）。每个文件校验通过后立即原子落盘，后续文件失败（例如向量下载失败）时已下载的模型不会丢弃、下次只补缺失项；旧版本更新器遗留在 `.recognition-staging/staging/` 下且校验通过的文件也会被复用，初始化成功后清理该暂存目录。
- 更新源默认 `https://github.com/muxidream-cn/re1999-character-toolkit/releases/latest/download/manifest.json`，可用 `RECOGNITION_UPDATE_MANIFEST_URL` 覆盖，`RECOGNITION_UPDATE_ASSET_BASE_URL` 可替换为镜像下载前缀。GitHub 不可达时默认通过 `RECOGNITION_UPDATE_GITHUB_PROXY`（默认 `https://gh-proxy.com/`）访问 `github.com` 清单、向量文件及 Release 资源重定向；设为空字符串则直连 GitHub，也可配置自建代理前缀。ONNX 使用清单内的 hf-mirror 地址，不经过 GitHub 代理。
- 客户端设置中的 GitHub 代理（`general.githubProxyEnabled`，默认关闭；`general.githubProxy`，默认 `https://gh-proxy.com/`）与上述服务端配置相互独立：开启后，Live2D 远程资源、角色识别的 GitHub Release 列表/清单/模型文件请求（Tauri 命令的 `proxy` 参数，Web 端由 `applyGithubProxyUrl` 改写）统一改写为「代理前缀 + 原始 GitHub 地址」，hf-mirror、jsDelivr 等非 GitHub 域名不受影响。
- 管理接口（需管理员权限）：`GET /wallpaper/recognition/model/status` 查看本机清单、引擎加载状态与更新器状态，返回的 `modelDir` / `manifestPath` 为相对仓库根目录的路径（错误信息中的模型目录同样脱敏为相对路径）；`POST /wallpaper/recognition/model/update` 立即触发一次检查。
- 定时任务由 `src/utils/timedTask.ts` 统一调度（仅保留角色识别更新任务）：默认启动 30 秒后检查一次，之后每 60 分钟检查一次（`RECOGNITION_AUTO_UPDATE`、`RECOGNITION_UPDATE_CHECK_ON_START`、`RECOGNITION_UPDATE_INTERVAL_MINUTES` 可调）。
- 下载先写入模型目录 `.recognition-staging/`，按清单校验字节数/SHA256/标签数量/向量长度后，在引擎排他锁内卸载模型并原子替换 `review_model/` 与 `manifest.json`；旧版本备份在 `.recognition-backup/`（保留一份），更新日志 `.recognition-update-journal.json` 用于启动时崩溃恢复。向量文件与模型目录已加入 `nodemon.json` 忽略列表，更新不会触发服务重启。
- 失败后每 5 分钟重试（`RECOGNITION_UPDATE_RETRY_MINUTES`），连续失败 10 次（`RECOGNITION_UPDATE_MAX_FAILURES`）邮件提醒管理员并停止本轮重试，等下一个 60 分钟定时周期重新尝试；重试期间不阻塞识别请求。

## 前端接入

- 抽象：`packages/app_core/src/adapters/recognition/`（`type.ts` 同时定义本地整图识别与云端裁切头像识别契约，以及版本列表/资源路径接口；`index.ts` 提供默认不支持实现、`configureRecognitionAdapter` / `getRecognitionAdapter`、`setRecognitionResourceRoot`）。
- Windows 适配器：`packages/app_windows/src/adapters/recognition.ts`（`invoke` 命令、`listen` 进度事件、`plugin-dialog` 选图/选资源文件夹、`getCurrentWebview().onDragDropEvent` 拖入、`convertFileSrc` 预览本地图片）。预览依赖 `tauri.conf.json` 的 `assetProtocol` 与 `tauri` 的 `protocol-asset` feature。
- Web 适配：`packages/app_web/src/adapters/recognition.ts`（`kind: "cloud"`、`supported: true`、`localInferenceAvailable: false`）+ `imageSource.ts`（虚拟路径 File 注册表、选图/拖入/预览/读字节），整图上传到 `/wallpaper/recognition`（`mode=image`）。
- Android 适配：`packages/app_android/src/adapters/recognition.ts`（`kind: "local"`、`supported: true`、`localInferenceAvailable: true`、`resourceFolderSelectionAvailable: false`），本地推理与模型下载/版本管理、云端整图推理均可用；相册选图按文件头魔数归一化到应用私有缓存目录，批量识别以 `ACTION_GET_CONTENT` 多选图片 + 逐张归一化缓存代替目录扫描并显示画廊，隐藏自定义资源文件夹入口。
- 能力开关：`RecognitionAdapter.localInferenceAvailable?: boolean` 默认为 `true`（兼容 Windows）；`resourceFolderSelectionAvailable?: boolean` 默认为 `true`，Android 置 `false` 以禁用资源文件夹选择、打开与手动导入说明。`useRecognition.ts` 据 `localInferenceAvailable` 推导 `cloudMode`；`app_core` 用 `isDesktop` 隐藏移动端拖入提示与图片检测框说明卡片，并让移动端显示画廊（桌面端仍按 `resourceFolderSelectionAvailable` 控制文件夹批量入口）。
- 页面：`app_core/src/views/recognition/`（`Index.vue` + 模型卡片、图片舞台、候选面板、版本管理弹窗 `RecognitionVersionManagerDialog.vue`），路由 `/wallpaper/recognition`，侧边栏「壁纸 → 角色识别」；模型卡片只保留首次下载/进度/取消/重试/删除，本地导入已移除。
- 设置页：`views/settings/config.ts` 新增「角色识别」分区，包含 `RecognitionSettingsPanel.vue`（当前版本摘要与「管理模型」入口，只读本地状态不主动发网络请求）与 `recognition.resourcePath` path 控件（`SettingsField` 按 `target: "recognition"` 泛化，交互与 Live2D 资源文件夹一致）；`utils/recognitionSettings.ts` 负责解析默认路径（启动时自动补全）、重置为 `%LOCALAPPDATA%\<应用ID>\recognition`。
- 版本管理弹窗：仿 Live2D 下载源弹窗，打开时调用 `listVersions()`（不强制刷新；顶部「检查更新」才 `refresh: true` 并提示是否已是最新），展示最新/当前使用/本地已安装徽标与发布时间；已安装版本右侧显示删除按钮（非当前版本同时显示下载/切换按钮），未安装版本右侧显示下载图标按钮；删除时若 `modelShared=true` 行内提示将仅删除向量文件，若为最后一个使用该模型的版本则行内询问并确认「全删（含模型）」；进度事件订阅与取消，卸载时取消订阅；底部按钮为「返回 / 打开 GitHub」（打开工具仓 Releases 页面）；不提供本地导入按钮，底部「手动导入说明」默认折叠、点击展开，内容为「资源目录下新建 `<版本号>/`（或 `current/`）并放置 `manifest.json`、`models/...`、`review_model/...`」的文件放置结构，说明下方固定提示：相同模型文件使用硬链接复用，不重复占用磁盘空间。
- 图片只通过本地路径走 IPC，不通过前端 IPC 传图片字节。

## 已知限制

- 模型能力限制：立绘 Top-1 约 94%，场景图约 61%，无脸图约 4%；非人形角色（如 APPLe）可能检测不到头部，此时走整图兜底，候选仅供参考。
- 「并列 ×N」表示该角色有多张入库图片并列最相似（常见于多人图共享标注），不代表识别结果不确定。
- 差异度低于阈值（默认 0.1785）才判定可信；`similarityPercent`（1−差异度）会高估错误匹配，主要参考 `confidencePercent`。
- PIL 与 Rust 重采样实现存在细微差异，可能造成向量微小偏移；以基线对拍结果校准容差，不要凭感觉改参数。
- `ort` 默认在构建期下载 ONNX Runtime 预编译库；若 CI 网络受限，可考虑改用 `load-dynamic` feature，并把 `onnxruntime.dll` 作为随包资源或放到 exe 同目录（届时需同步调整打包配置）。
- Android 端 `ort-sys` 预编译库仅提供 `aarch64-linux-android` 与 `x86_64-linux-android`（带 `nnapi` 标签，故 Android 依赖需开启 `nnapi`），其余 ABI 需在 NDK 中自行编译 ONNX Runtime 并配置 `ORT_LIB_PATH`；模型与 ORT 运行时内存占用、低版本 Android 的 NNAPI 回退仍需真机验证。
- Android 端受分区存储限制，模型固定存放在应用私有目录，不支持自定义资源文件夹与系统文件管理器打开目录；`tauri-plugin-dialog` 在 Android 仅有 `ACTION_GET_CONTENT`（无目录选择），故批量识别以多选图片 + 逐张归一化到私有缓存目录替代目录扫描；相册图片经 `content://` URI 读取后按魔数写入缓存目录再交由 Rust 推理或云端上传。

## 第三方许可

- CCIP ONNX 模型（`deepghs/ccip_onnx`，`ccip-caformer-24-randaug-pruned`）：OpenRAIL 许可；使用与分发须遵循其条款（仅用于角色相似度特征提取）。
- 头部检测模型（`deepghs/anime_head_detection`，`head_detect_v2.0_s`）：MIT 许可。
- 模型文件不提交仓库，仅由 `scripts/build-recognition-model-pack.mjs` 从 `re1999-clf` 本地缓存组装后托管分发；应用内模型资源下载/导入前应保留对应许可说明。
