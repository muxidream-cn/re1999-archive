import { Code2, Download, Eclipse, Globe, Image as ImageIcon, Moon, PawPrint, RefreshCcw, ScanFace, Search, Settings, Sun, Users } from "@lucide/vue"

import { ThemeMode } from "@app/core/types/system"
import { createSvgIcon } from "@app/core/utils/svgIcon"

import type { Component } from "vue"

/** 日夜切换的主题模式 */
export type QuickThemeMode = (typeof ThemeMode)[keyof typeof ThemeMode]

/** 单个快捷按钮配置项 */
export interface QuickActionItem {
  /** 动作 id */
  id: string
}

/** 可选快捷动作定义 */
export interface QuickActionDefinition {
  id: string
  label: string
  description: string
  icon: Component
  /** 站内路由地址（仅路由类动作） */
  routePath?: string
}

/** 日夜切换的三种模式（同时作为点击循环切换的顺序：日间 → 夜间 → 跟随系统） */
export const QUICK_THEME_MODE_OPTIONS: readonly { label: string; value: QuickThemeMode; icon: Component }[] = [
  { label: "日间模式", value: ThemeMode.light, icon: Sun },
  { label: "夜间模式", value: ThemeMode.dark, icon: Moon },
  { label: "跟随系统", value: ThemeMode.auto, icon: Eclipse },
]

/** 全部可选快捷动作（顺序即配置页展示顺序） */
export const QUICK_ACTION_CATALOG: readonly QuickActionDefinition[] = [
  { id: "download", label: "下载", description: "打开客户端下载弹窗", icon: Download },
  {
    id: "route:/wallpaper/home",
    label: "检索&下载",
    description: "直接跳转到检索&下载页",
    icon: Search,
    routePath: "/wallpaper/home",
  },
  {
    id: "route:/wallpaper/role",
    label: "角色管理",
    description: "直接跳转到角色管理页",
    icon: Users,
    routePath: "/wallpaper/role",
  },
  {
    id: "route:/wallpaper/live2d",
    label: "Live2D",
    description: "直接跳转到 Live2D 页",
    icon: PawPrint,
    routePath: "/wallpaper/live2d",
  },
  {
    id: "route:/wallpaper/recognition",
    label: "角色识别",
    description: "直接跳转到角色识别页",
    icon: ScanFace,
    routePath: "/wallpaper/recognition",
  },
  {
    id: "route:/settings",
    label: "设置",
    description: "直接跳转到设置页",
    icon: Settings,
    routePath: "/settings",
  },
  { id: "website", label: "官网", description: "在浏览器中打开官网", icon: Globe },
  { id: "github", label: "GitHub", description: "在浏览器中打开项目地址", icon: createSvgIcon("github") },
  { id: "background", label: "切换背景图", description: "随机切换当前背景图，仅日间模式可用", icon: ImageIcon },
  { id: "theme", label: "日夜切换", description: "点击后在日间 / 夜间 / 跟随系统之间循环切换", icon: RefreshCcw },
]

/** 默认启用的快捷按钮（顺序：下载 / 官网 / GitHub / 日夜切换 / 设置；按端过滤后展示） */
export const DEFAULT_QUICK_ACTIONS: QuickActionItem[] = [
  { id: "download" },
  { id: "website" },
  { id: "github" },
  { id: "theme" },
  { id: "route:/settings" },
]

/** 默认快捷按钮配置的持久化字符串 */
export const DEFAULT_QUICK_ACTIONS_VALUE = JSON.stringify(DEFAULT_QUICK_ACTIONS)

/**
 * 按 id 查找动作定义
 * @param id 动作 id
 */
export const getQuickActionDefinition = (id: string): QuickActionDefinition | undefined => QUICK_ACTION_CATALOG.find((item) => item.id === id)

/**
 * 获取动作在配置页展示的图标
 * @param item 快捷按钮配置项
 */
export const getQuickActionIcon = (item: QuickActionItem): Component => getQuickActionDefinition(item.id)?.icon ?? Code2

/**
 * 获取主题模式对应的图标
 * @param mode 主题模式
 */
export const getQuickThemeModeIcon = (mode: QuickThemeMode): Component =>
  QUICK_THEME_MODE_OPTIONS.find((option) => option.value === mode)?.icon ?? Sun

/**
 * 获取主题模式的中文名称
 * @param mode 主题模式
 */
export const getQuickThemeModeLabel = (mode: QuickThemeMode): string =>
  QUICK_THEME_MODE_OPTIONS.find((option) => option.value === mode)?.label ?? "日间模式"

/**
 * 获取点击「日夜切换」后的下一个模式（日间 → 夜间 → 跟随系统 → 日间）
 * @param mode 当前主题模式
 */
export const getNextQuickThemeMode = (mode: QuickThemeMode): QuickThemeMode => {
  const current = QUICK_THEME_MODE_OPTIONS.findIndex((option) => option.value === mode)
  return QUICK_THEME_MODE_OPTIONS[(current + 1) % QUICK_THEME_MODE_OPTIONS.length]?.value ?? ThemeMode.light
}

/**
 * 解析并清洗快捷按钮配置（容忍脏数据：过滤未知动作、去重）
 * @param raw 持久化的 JSON 字符串或已解析数组
 */
export const parseQuickActions = (raw: unknown): QuickActionItem[] => {
  let source: unknown = raw
  if (typeof raw === "string") {
    try {
      source = JSON.parse(raw)
    } catch {
      return DEFAULT_QUICK_ACTIONS.map((item) => ({ ...item }))
    }
  }
  if (!Array.isArray(source)) return DEFAULT_QUICK_ACTIONS.map((item) => ({ ...item }))

  const result: QuickActionItem[] = []
  const seen = new Set<string>()
  for (const entry of source) {
    if (!entry || typeof entry !== "object") continue
    const id = String((entry as { id?: unknown }).id ?? "")
    if (!getQuickActionDefinition(id) || seen.has(id)) continue
    result.push({ id })
    seen.add(id)
  }
  return result
}

/**
 * Schema 写入前归一化快捷按钮配置
 * @param value 待写入值
 */
export const normalizeQuickActionsValue = (value: unknown): string => JSON.stringify(parseQuickActions(value))

/**
 * 路由类动作是否指向当前页面
 * @param id 动作 id
 * @param currentPath 当前路由路径
 */
export const isQuickActionRouteActive = (id: string, currentPath: string): boolean => {
  const routePath = getQuickActionDefinition(id)?.routePath
  return !!routePath && routePath === currentPath
}

/**
 * 动作在当前端是否显示（不满足时顶栏、预览与便捷功能中都不显示）
 * - 下载：仅 Web 端
 * - 官网：仅程序端（非 Web 端）
 * - 其余：全端显示
 * @param id 动作 id
 * @param isWeb 是否 Web 端
 */
export const isQuickActionVisible = (id: string, isWeb: boolean): boolean => {
  if (id === "download") return isWeb
  if (id === "website") return !isWeb
  return true
}
