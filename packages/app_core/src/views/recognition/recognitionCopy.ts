/** 角色识别页面统一文案：按状态与能力渲染，避免各端文案分叉 */

/** 支持的图片格式展示文案 */
export const RECOGNITION_IMAGE_FORMATS = "PNG / JPG / JPEG / WEBP / BMP / GIF"

/** 角色识别页通用文案 */
export const recognitionCopy = {
  /** 图片格式校验失败 */
  imageFormatError: "仅支持 png / jpg / jpeg / webp / bmp / gif 图片",
  /** 本地模型未安装提示 */
  localModelMissing: "本地推理未安装，请点击右上角「管理本地推理」下载并启用模型",
  /** 当前端仅支持云端推理 */
  cloudOnlyLocalUnavailable: "当前端仅支持云端推理，请使用云端识别",
  /** 当前端仅云端、无需本地模型 */
  cloudOnlyNoModel: "当前端仅支持云端推理，无需下载本地推理模型",
  /** 当前端不支持云端推理 */
  cloudUnsupported: "当前端暂不支持云端推理",
  /** 云端模式下不支持批量识别 */
  cloudBatchUnsupported: "云端推理暂不支持批量识别，请切换到本地推理后使用「识别全部」",
  /** 未选择图片 */
  noImageSelected: "请先选择要识别的图片",
  /** 未选择文件夹 */
  folderNotSelected: "请先选择图片文件夹",
  /** 文件夹内没有受支持的图片 */
  folderEmpty: "未找到受支持的图片（png / jpg / jpeg / webp / bmp / gif）",
  /** 图片检测框描述 */
  panelDescription: "选择或拖入图片后会自动识别；识别后可点击检测框切换查看不同头部的候选。",
  /** 拖入悬停提示 */
  panelDropHint: "松开鼠标以载入图片",
  /** 空态选择提示 */
  panelPickHint: "选择或拖入图片",
  /** 识别中遮罩文案 */
  panelRecognizing: "正在识别…",
  /** 空闲提示 */
  panelIdleHint: "图片置入后会自动识别。",
  /** 选择图片按钮 */
  pickImageButton: "选择图片",
  /** 管理本地推理按钮 */
  manageLocalButton: "管理本地推理",
  /** 未接入角色识别卡片标题 */
  unsupportedTitle: "当前平台暂未接入角色识别",
  /** 未接入角色识别卡片描述 */
  unsupportedDescription: "当前构建未启用本地或云端识别能力。",
  /** 推理配置按钮文案 */
  runtimeConfigButton: "推理配置",
  /** 推理配置弹窗标题 */
  runtimeConfigTitle: "推理配置",
  /** 推理配置弹窗说明 */
  runtimeConfigDescription: "调整本机推理参数；仅影响线程数、候选数与阈值口径，不会改变已下载的模型与向量数据，保存后下次识别生效。",
  /** 共用配置开关标签 */
  runtimeConfigSharedLabel: "共用配置",
  /** 共用配置开关说明 */
  runtimeConfigSharedOnHint: "当前所有模型版本使用同一套参数。",
  /** 共用配置开关说明 */
  runtimeConfigSharedOffHint: "当前可为每个版本单独保存推理参数。",
  /** 共用配置开启提示 */
  runtimeConfigSharedOn: "已开启所有版本共用同一份配置",
  /** 共用配置关闭提示 */
  runtimeConfigSharedOff: "已关闭共用，可为各版本单独设置配置",
  /** 共用配置下阻断切换版本 Tab 的提示 */
  runtimeConfigSharedBlocked: "所有版本共用同一份配置，关闭共用后可分别设置",
  /** 共用模式 Tabs 下方提示 */
  runtimeConfigSharedBlockedHint: "当前共用一份配置，版本切换已锁定",
  /** 无已安装版本提示 */
  runtimeConfigNoVersions: "暂无已安装的模型版本，当前可编辑共用配置；安装版本后即可按版本分别设置。",
  /** 线程数标签 */
  runtimeConfigThreadsLabel: "推理线程数",
  /** 线程数说明 */
  runtimeConfigThreadsHint: "控制 ONNX Runtime 的 CPU 线程数，默认 4；数值越高越快但占用更多 CPU 与内存。",
  /** 候选数标签 */
  runtimeConfigTopKLabel: "Top-K 候选数量",
  /** 候选数说明 */
  runtimeConfigTopKHint: "每张图片返回的候选角色数量，默认 5；不会改变向量与相似度计算。",
  /** 阈值默认开关标签 */
  runtimeConfigThresholdDefaultLabel: "使用模型默认阈值",
  /** 自定义阈值标签 */
  runtimeConfigThresholdLabel: "自定义差异度阈值",
  /** 阈值说明 */
  runtimeConfigThresholdHint: "范围 0.001–1，越小判定越严格；仅影响候选置信度口径，不改变模型与向量。",
  /** 共用模式下阈值默认说明 */
  runtimeConfigSharedThresholdHint: "各版本使用自身模型清单阈值（未声明时回退内置默认值）",
  /** 保存按钮 */
  runtimeConfigSaveButton: "保存配置",
  /** 保存中 */
  runtimeConfigSaving: "保存中…",
  /** 保存成功提示 */
  runtimeConfigSaved: "推理配置已保存，下次识别生效",
  /** 恢复默认按钮 */
  runtimeConfigResetButton: "恢复默认",
  /** 已填入默认值提示 */
  runtimeConfigResetDone: "已填入默认值，点击保存后生效",
  /** 线程数校验失败 */
  runtimeConfigThreadsError: "推理线程数需在 1–16 之间",
  /** 候选数校验失败 */
  runtimeConfigTopKError: "Top-K 候选数量需在 1–20 之间",
  /** 阈值校验失败 */
  runtimeConfigThresholdError: "自定义阈值需在 0.001–1 之间的数字",
} as const

/**
 * 图片大小限制提示（按当前推理模式与端侧上限生成）
 * @param cloudMode 是否云端模式
 * @param maxMb 当前模式单张图片大小上限（MB）
 */
export const imageLimitHint = (cloudMode: boolean, maxMb: number) =>
  cloudMode
    ? `支持 ${RECOGNITION_IMAGE_FORMATS}，单张不超过 ${maxMb} MB、像素不超过 4096×4096。`
    : `支持 ${RECOGNITION_IMAGE_FORMATS}，单张不超过 ${maxMb} MB。`

/**
 * 批量导入跳过部分图片的提示
 * @param imported 已导入数量
 * @param skipped 跳过数量
 */
export const skippedImagesToast = (imported: number, skipped: number) => `已导入 ${imported} 张，${skipped} 张不支持或超出数量上限`

/**
 * 选中图片数量标签
 * @param count 图片数量
 */
export const selectedImagesLabel = (count: number) => `已选 ${count} 张图片`

/**
 * 图片数量超限提示
 * @param maxCount 最大数量
 */
export const imageCountLimitText = (maxCount: number) => `图片数量超过 ${maxCount} 张，仅保留前 ${maxCount} 张。`
