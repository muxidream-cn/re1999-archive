import { Info, Megaphone, Palette, PawPrint, ScanFace, Settings2, UserRound } from "@lucide/vue"

import { isAppWindowSupported } from "@app/core/adapters/appWindow"
import { getLive2DAdapter } from "@app/core/adapters/live2d"
import { getRecognitionAdapter, resolveRecognitionCapabilities } from "@app/core/adapters/recognition"
import { openUrl } from "@app/core/adapters/utils"
import useDevice from "@app/core/hooks/useDevice"
import { OFFICIAL_WEBSITE_URL } from "@app/core/utils/platform"
import { createSvgIcon } from "@app/core/utils/svgIcon"
import { settingMeta } from "@app/core/views/settings/schema.js"

import AboutSection from "./components/AboutSection.vue"
import AnnouncementSection from "./components/AnnouncementSection.vue"
import GithubSettings from "./components/GithubSettings.vue"
import Live2DSettingsSources from "./components/Live2DSettingsSources.vue"
import QuickActionsSettings from "./components/QuickActionsSettings.vue"
import RecognitionSettingsPanel from "./components/RecognitionSettingsPanel.vue"
import ThemeSettingsPanel from "./components/ThemeSettingsPanel.vue"
import { defineSettingsField, type AboutAppInfo, type SettingsSectionConfig } from "./types"

const currentVersion: string = import.meta.env.VITE_APP_VERSION

/** 组件透明度的取值范围来自 Schema，避免 UI 与存储两侧各写一套 */
const opacityBounds = settingMeta("general.componentOpacity").bounds

/**
 * 构建设置页配置（运行时按当前端能力决定分区与字段显隐）
 *
 * - 所有分区 / 字段均由此驱动，接入真实接口时只需替换或增删配置，不用改页面组件
 * - 字段的名称 / 说明 / 默认值来自 `settings/schema.ts`，这里只声明控件细节
 * - 值变化后的副作用（CSS 变量等）由 Schema 的 `applyValue` 负责，无需在 onChange 里重复
 * - `visible: false` 的分区不会渲染，也不出现在左侧导航；当前端不可用的字段直接不生成
 */
export const getSettingsSections = (): SettingsSectionConfig[] => {
  const { isWeb } = useDevice()
  const appWindowSupported = isAppWindowSupported()
  const live2dAdapter = getLive2DAdapter()
  const live2dPathFieldAvailable = live2dAdapter.supported && live2dAdapter.storageMode === "filesystem" && live2dAdapter.canPickDirectory
  const recognitionCapabilities = resolveRecognitionCapabilities(getRecognitionAdapter())

  return [
    {
      id: "general",
      title: "通用",
      icon: Settings2,
      visible: true,
      fields: [
        ...(appWindowSupported
          ? [
              {
                ...defineSettingsField("general.closeBehavior", {
                  type: "select",
                  options: settingMeta("general.closeBehavior").options,
                }),
              },
              {
                ...defineSettingsField("general.closeAsk", {
                  type: "switch",
                }),
              },
            ]
          : []),
        {
          ...defineSettingsField("general.language", {
            type: "select",
            options: settingMeta("general.language").options,
            disabled: true,
          }),
        },
      ],
      // 便捷功能开关与配置入口（右上角快捷按钮的多选与排序）
      component: QuickActionsSettings,
    },
    {
      id: "theme",
      title: "主题",
      icon: Palette,
      visible: true,
      // 主题模式选择与背景图入口（含切换/清除抽屉）由自定义组件渲染
      component: ThemeSettingsPanel,
      componentFirst: true,
      fields: [
        {
          ...defineSettingsField("general.componentOpacity", {
            type: "slider",
            min: opacityBounds.min,
            max: opacityBounds.max,
            step: opacityBounds.step,
            format: (value: number) => `${Math.round(value * 100)}%`,
          }),
        },
        {
          ...defineSettingsField("general.containerColor", { type: "color" }),
        },
      ],
    },
    {
      id: "network",
      title: "Github 配置",
      icon: createSvgIcon("github"),
      visible: true,
      // GitHub Token 与 GitHub 代理由 Live2D 远程资源与角色识别共用，所有端统一展示
      component: GithubSettings,
    },
    {
      id: "live2d",
      title: "Live2D",
      icon: PawPrint,
      visible: true,
      // 资源文件夹字段仅在支持桌面端本地目录的端展示；Web 端由自定义组件提供来源配置
      fields: live2dPathFieldAvailable
        ? [
            {
              ...defineSettingsField("live2d.resourcePath", {
                type: "path",
                placeholder: "选择或输入 Live2D 资源文件夹路径",
              }),
            },
          ]
        : [],
      // GitHub 下载源等桌宠设置排在资源文件夹字段之前
      component: Live2DSettingsSources,
      componentFirst: true,
    },
    {
      id: "recognition",
      title: "角色识别",
      icon: ScanFace,
      // 仅支持本地推理的端展示；路径字段仅支持自定义资源目录的端展示
      visible: recognitionCapabilities.hasLocalInference,
      fields: recognitionCapabilities.canChangeResourceFolder
        ? [
            {
              ...defineSettingsField("recognition.resourcePath", {
                type: "path",
                target: "recognition",
                placeholder: "选择或输入角色识别资源文件夹路径",
              }),
            },
          ]
        : [],
      // 本地推理模型版本管理排在资源文件夹字段之前
      component: RecognitionSettingsPanel,
      componentFirst: true,
    },
    /* 单独设置页面 */
    {
      id: "announcement",
      title: "公告",
      icon: Megaphone,
      visible: false,
      component: AnnouncementSection,
      componentProps: {
        announcements: [
          {
            id: 1,
            date: "2026-10-28",
            title: "壁纸库版本更新",
            content: "新增《重返未来：1999》近期活动角色壁纸共 32 张，支持按版本筛选下载。",
          },
          {
            id: 2,
            date: "2026-10-12",
            title: "下载器 Beta 上线",
            content: "桌面端下载器进入 Beta 阶段，支持断点续传与批量下载，欢迎反馈问题。",
          },
          {
            id: 3,
            date: "2026-09-30",
            title: "站点维护公告",
            content: "服务器将于凌晨 2:00 - 4:00 进行维护，期间下载服务可能短暂不可用。",
          },
        ],
      },
    },
    {
      id: "account",
      title: "账户",
      icon: UserRound,
      // 接口与功能尚未完成，先隐藏；完成后改为 true 即可
      visible: false,
      fields: [
        {
          ...defineSettingsField("account.nickname", { type: "input", placeholder: "登录后可用", disabled: true }),
        },
        {
          ...defineSettingsField("account.autoLogin", { type: "switch" }),
        },
      ],
    },
    {
      id: "about",
      title: "关于",
      icon: Info,
      visible: true,
      component: AboutSection,
      componentProps: {
        appInfo: {
          name: "默默的小站：游戏壁纸",
          version: currentVersion,
          description: "《重返未来：1999》游戏壁纸收录与下载工具",
          // 链接按展示顺序排列
          links: [
            { label: "项目地址", url: "https://github.com/muxidream-cn/re1999-archive" },
            { label: "项目官网", url: OFFICIAL_WEBSITE_URL, hide: isWeb.value },
            { label: "隐私协议", url: "/privacyPolicy.html" },
          ],
          copyright: "Copyright © 2026 默默 (MoMo). 保留所有权利.",
        } satisfies AboutAppInfo,
        openUrl: (url: string) => openUrl(url),
      },
    },
  ]
}

/** 可见的分区（页面渲染与左侧导航共用，需在端侧适配器初始化后调用） */
export const getVisibleSections = (): SettingsSectionConfig[] => getSettingsSections().filter((section) => section.visible !== false)
