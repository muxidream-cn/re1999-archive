import { configureAppWindow } from "@app/core/adapters/appWindow"
import { configureFileSaver } from "@app/core/adapters/fileSaver"
import { configureLive2DAdapter } from "@app/core/adapters/live2d"
import { configureRecognitionAdapter } from "@app/core/adapters/recognition"
import { configureSpider } from "@app/core/adapters/spider"
import { configureUpdater } from "@app/core/adapters/updater"
import { configureUtils } from "@app/core/adapters/utils"
import { configureApiClient } from "@app/core/apis/client"

import { createWindowsAppWindowAdapter } from "@/adapters/appWindow"
import { createWindowsFileSaver } from "@/adapters/fileSaver"
import { createWindowsHttpClient } from "@/adapters/http"
import { createWindowsLive2DAdapter } from "@/adapters/live2d"
import { createWindowsRecognitionAdapter } from "@/adapters/recognition"
import { spiderConfig } from "@/adapters/spider"
import { windowsUpdater } from "@/adapters/updater"
import { createWindowsUtils } from "@/adapters/utils"

/** 应用启动前初始化各项配置 */
export const bootstrap = () => {
  // 配置 API 客户端
  configureApiClient(createWindowsHttpClient(import.meta.env.VITE_APP_BASE_API))
  configureAppWindow(createWindowsAppWindowAdapter())
  configureFileSaver(createWindowsFileSaver())
  configureUtils(createWindowsUtils())
  // 配置平台更新适配器，供共享 UpdateDialog 与设置页手动检查共用
  configureUpdater(windowsUpdater)
  // 配置 Live2D 资源目录选择与模型文件读取
  configureLive2DAdapter(createWindowsLive2DAdapter())
  // 配置本地角色识别（模型资源首次使用时下载，推理在本地完成）
  configureRecognitionAdapter(createWindowsRecognitionAdapter())
  // 配置首页蜘蛛，按端提供缩放与定位
  configureSpider(spiderConfig)
}
