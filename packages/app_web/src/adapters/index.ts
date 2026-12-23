import { configureLive2DAdapter } from "@app/core/adapters/live2d"
import { configureRecognitionAdapter } from "@app/core/adapters/recognition"
import { configureSpider } from "@app/core/adapters/spider"
import { configureUtils } from "@app/core/adapters/utils"
import { configureApiClient } from "@app/core/apis/client"

import { createWebHttpClient } from "@/adapters/http"
import { createWebLive2DAdapter } from "@/adapters/live2d"
import { createWebRecognitionAdapter } from "@/adapters/recognition"
import { spiderConfig } from "@/adapters/spider"
import { createWindowsUtils } from "@/adapters/utils"

/** 应用启动前初始化各项配置 */
export const bootstrap = () => {
  // 配置 API 客户端
  configureApiClient(createWebHttpClient(import.meta.env.VITE_APP_BASE_API))
  configureUtils(createWindowsUtils())
  // 配置首页蜘蛛，按端提供缩放与定位
  configureSpider(spiderConfig)
  // 配置角色识别：Web 端通过服务端 /wallpaper/recognition 识别裁切头像或整图
  configureRecognitionAdapter(createWebRecognitionAdapter())
  // 配置 Live2D：Web 端支持远程地址（GitHub 目录 / 静态资源基址）与本地目录导入，文件缓存到 IndexedDB
  configureLive2DAdapter(createWebLive2DAdapter())
}
