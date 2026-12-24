import { setAppCloseAsk, setAppCloseBehavior, setLive2DResourceRoot } from "@app/core/adapters/appWindow"
import { setRecognitionResourceRoot } from "@app/core/adapters/recognition"
import { ThemeMode } from "@app/core/types/system"
import { DEFAULT_QUICK_ACTIONS_VALUE, normalizeQuickActionsValue } from "@app/core/utils/quickActions"
import { DEFAULT_CONTAINER_COLOR, MIN_COMPONENT_OPACITY, applyComponentOpacity, applyContainerColor } from "@app/core/utils/theme"

/** 存储位置：local 为长期（localStorage），session 为临时（sessionStorage，会话结束即失效） */
export type SettingStorage = "local" | "session"

/** 生效方式：live 立即生效；reload 需刷新页面；restart 需重启应用 */
export type SettingApplyMode = "live" | "reload" | "restart"

/** 所有设置项的公共元信息 */
type SettingBase = {
  /** 名称 */
  label: string
  /** 说明，仅作文档与悬浮提示，不在设置页字段下方展示 */
  description: string
  storage: SettingStorage
  apply: SettingApplyMode
  /** 启动时是否把持久化值应用一遍（如写 CSS 变量） */
  applyOnStartup?: boolean
  /** 值写入后的运行时副作用；只允许纯 DOM 操作，禁止访问 Pinia，避免与 useSettings 循环依赖 */
  applyValue?: (value: any) => void | Promise<void>
  /** 写入前裁剪 / 纠正脏值（来自 localStorage 的异常数据不能污染 DOM） */
  normalize?: (value: any) => any
}

/** 单个设置项：值类型与默认值由判别联合约束，避免二者不一致 */
export type SettingItem = SettingBase &
  (
    | { valueType: "boolean"; default: boolean }
    | { valueType: "number"; default: number; bounds?: { min?: number; max?: number; step?: number } }
    | { valueType: "string"; default: string; options?: readonly { label: string; value: string }[] }
    | { valueType: "string|null"; default: string | null }
  )

/** 由 Schema 条目推断出值的 TS 类型 */
export type SettingValueOf<T> = T extends { valueType: "boolean" }
  ? boolean
  : T extends { valueType: "number" }
    ? number
    : T extends { valueType: "string|null" }
      ? string | null
      : string

/** GitHub 代理默认地址（与服务端 RECOGNITION_UPDATE_GITHUB_PROXY 默认值保持一致） */
export const DEFAULT_GITHUB_PROXY_URL = "https://gh-proxy.com/"

const THEME_OPTIONS = [
  { label: "日间模式", value: ThemeMode.light },
  { label: "夜间模式", value: ThemeMode.dark },
  { label: "跟随系统", value: ThemeMode.auto },
] as const

const LANGUAGE_OPTIONS = [
  { label: "简体中文", value: "zh-CN" },
  { label: "English", value: "en-US" },
] as const

const CLOSE_BEHAVIOR_OPTIONS = [
  { label: "最小化到托盘", value: "minimize" },
  { label: "直接退出", value: "exit" },
] as const

/**
 * 主题模式仅接受三个枚举值，脏值回落到夜间模式
 * @param value 待校验的主题模式
 */
const normalizeTheme = (value: string): string =>
  value === ThemeMode.light || value === ThemeMode.dark || value === ThemeMode.auto ? value : ThemeMode.dark

/**
 * 设置项 Schema：全项目唯一真值源
 *
 * - key 即对象键，统一在这里定义，拼错 key 会在编译期报错
 * - `description` 只作说明，不在设置页渲染
 * - `applyValue` 必须是纯 DOM 操作（Schema 不依赖 Pinia）
 */
export const SETTINGS = {
  "general.theme": {
    label: "主题模式",
    description: "跟随系统会随系统外观设置自动切换",
    valueType: "string",
    default: ThemeMode.dark,
    options: THEME_OPTIONS,
    storage: "local",
    apply: "live",
    normalize: (value: string) => normalizeTheme(value),
  },
  "general.closeBehavior": {
    label: "关闭主窗口时",
    description: "选择最小化到系统托盘（可从右下角托盘图标恢复）或直接退出应用；未开启关闭询问时直接按此执行",
    valueType: "string",
    default: "minimize",
    options: CLOSE_BEHAVIOR_OPTIONS,
    storage: "local",
    apply: "live",
    applyOnStartup: true,
    normalize: (value: string) => (value === "exit" ? "exit" : "minimize"),
    applyValue: (value: string) => setAppCloseBehavior(value === "exit" ? "exit" : "minimize"),
  },
  "general.closeAsk": {
    label: "关闭时询问",
    description: "关闭主窗口时弹窗询问最小化到托盘还是直接关闭，并可在弹窗中随时关闭此询问",
    valueType: "boolean",
    default: true,
    storage: "local",
    apply: "live",
    applyOnStartup: true,
    applyValue: (value: boolean) => setAppCloseAsk(Boolean(value)),
  },
  "general.githubToken": {
    label: "GitHub Token",
    description:
      "可选的 GitHub 个人访问令牌，供 Live2D 远程资源与角色识别的 GitHub API 请求使用（匿名每小时 60 次，带 Token 每小时 5000 次）；保存在当前设备本地，留空时回退到 GITHUB_TOKEN 环境变量",
    valueType: "string",
    default: "",
    storage: "local",
    apply: "live",
    normalize: (value: string) => String(value ?? "").trim(),
  },
  "general.githubProxyEnabled": {
    label: "GitHub 代理",
    description:
      "开启后，Live2D 远程资源与角色识别等 GitHub 请求（API、raw、Release 资源）将通过下方代理前缀访问，适用于 GitHub 直连不稳定的网络环境",
    valueType: "boolean",
    default: false,
    storage: "local",
    apply: "live",
  },
  "general.githubProxy": {
    label: "GitHub 代理地址",
    description: "GitHub 代理前缀，默认与服务端保持一致；代理地址需以 http:// 或 https:// 开头，请求会改写为「代理前缀 + 原始 GitHub 地址」",
    valueType: "string",
    default: DEFAULT_GITHUB_PROXY_URL,
    storage: "local",
    apply: "live",
    normalize: (value: string) => String(value ?? "").trim(),
  },
  "general.backgroundImage": {
    label: "背景图",
    description: "空值(null)表示从未设置，日间模式下会随机取一张；空字符串表示用户主动清除；字符串为已设置的图片地址",
    valueType: "string|null",
    default: null,
    storage: "local",
    apply: "live",
  },
  "general.componentOpacity": {
    label: "组件透明度",
    description: "日间模式下调整卡片、侧边栏与弹层的背景不透明度",
    valueType: "number",
    default: 1,
    bounds: { min: MIN_COMPONENT_OPACITY, max: 1, step: 0.01 },
    storage: "local",
    apply: "live",
    applyOnStartup: true,
    normalize: (value: number) => {
      const opacity = Number(value)
      return Number.isFinite(opacity) ? Math.min(1, Math.max(MIN_COMPONENT_OPACITY, opacity)) : 1
    },
    applyValue: (value: number) => applyComponentOpacity(value),
  },
  "general.containerColor": {
    label: "容器颜色",
    description: "日间模式下卡片、侧边栏与弹层的背景色，与组件透明度组合生效",
    valueType: "string",
    default: DEFAULT_CONTAINER_COLOR,
    storage: "local",
    apply: "live",
    applyOnStartup: true,
    normalize: (value: string) => (/^#[\da-fA-F]{6}$/.test(String(value)) ? String(value).toLowerCase() : DEFAULT_CONTAINER_COLOR),
    applyValue: (value: string) => applyContainerColor(value),
  },
  "general.language": {
    label: "界面语言",
    description: "切换后需要刷新页面才能完全生效，暂未接入多语言",
    valueType: "string",
    default: "zh-CN",
    options: LANGUAGE_OPTIONS,
    storage: "local",
    apply: "reload",
  },
  "general.quickActions": {
    label: "便捷功能",
    description: "右上角快捷按钮的启用列表与顺序",
    valueType: "string",
    default: DEFAULT_QUICK_ACTIONS_VALUE,
    storage: "local",
    apply: "live",
    normalize: (value: string) => normalizeQuickActionsValue(value),
  },
  "account.nickname": {
    label: "昵称",
    description: "账号昵称，登录后可用",
    valueType: "string",
    default: "",
    storage: "local",
    apply: "live",
  },
  "account.autoLogin": {
    label: "自动登录",
    description: "启动时自动恢复登录状态",
    valueType: "boolean",
    default: false,
    storage: "local",
    apply: "live",
  },
  "update.autoCheck": {
    label: "启动时检查更新",
    description: "关闭后启动不再自动检查；设置页手动检查不受影响",
    valueType: "boolean",
    default: true,
    storage: "local",
    apply: "live",
  },
  "update.autoCheckOnce": {
    label: "本次会话已自动检查更新",
    description: "会话级标记，保证自动检查在一次会话（含刷新）内只执行一次，关闭应用后自动失效",
    valueType: "boolean",
    default: false,
    storage: "session",
    apply: "live",
  },
  "announcement.notify": {
    label: "接收公告通知",
    description: "开启后将在启动时展示最新公告",
    valueType: "boolean",
    default: true,
    storage: "local",
    apply: "live",
  },
  "live2d.resourcePath": {
    label: "Live2D 资源文件夹",
    description: "存放 Live2D 模型资源的根目录，目录内按角色分包，命名与格式同示例项目；模型文件不随应用分发，请自行下载后指定",
    valueType: "string",
    default: "",
    storage: "local",
    apply: "live",
    applyOnStartup: true,
    normalize: (value: string) => String(value ?? "").trim(),
    applyValue: (value: string) => setLive2DResourceRoot(String(value ?? "").trim()),
  },
  "recognition.resourcePath": {
    label: "角色识别资源文件夹",
    description: "存放角色识别模型的根目录：current 为当前生效模型，其他版本按版本号目录保存；默认为程序本地数据目录下的 recognition 文件夹",
    valueType: "string",
    default: "",
    storage: "local",
    apply: "live",
    applyOnStartup: true,
    normalize: (value: string) => String(value ?? "").trim(),
    applyValue: (value: string) => setRecognitionResourceRoot(String(value ?? "").trim()),
  },
  "recognition.inferenceMode": {
    label: "角色识别推理方式",
    description: "识别页使用本地推理还是云端推理（也可在识别页左上角徽章旁的切换按钮修改）",
    valueType: "string",
    default: "local",
    storage: "local",
    apply: "live",
    normalize: (value: string) => (value === "cloud" ? "cloud" : "local"),
  },
  "live2d.defaultPetModel": {
    label: "默认桌宠模型",
    description: "在本地已安装的模型中选择默认桌宠；Live2D 页面首次加载时也会优先选中该模型，开启“桌宠随程序启动”后启动时自动打开",
    valueType: "string",
    default: "",
    storage: "local",
    apply: "live",
    normalize: (value: string) => String(value ?? "").trim(),
  },
  "live2d.petMode": {
    label: "桌宠模式",
    description: "桌宠功能总开关，开启后才能使用桌宠相关设置（含随程序启动自动打开默认桌宠）",
    valueType: "boolean",
    default: false,
    storage: "local",
    apply: "live",
  },
  "live2d.petAutoStart": {
    label: "桌宠随程序启动",
    description: "开启后在桌宠模式开启的前提下，应用启动时自动打开默认桌宠模型（需已配置资源文件夹且该模型已安装）",
    valueType: "boolean",
    default: false,
    storage: "local",
    apply: "live",
  },
} as const satisfies Record<string, SettingItem>

/** 所有设置项的唯一 key */
export type SettingKey = keyof typeof SETTINGS

/** 指定 key 对应的值类型 */
export type SettingValue<K extends SettingKey> = SettingValueOf<(typeof SETTINGS)[K]>

/** 全部设置项 key（遍历用） */
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[]

/**
 * 取某个设置项的元信息
 * @param key 设置项唯一键
 */
export const settingMeta = <K extends SettingKey>(key: K) => SETTINGS[key]
