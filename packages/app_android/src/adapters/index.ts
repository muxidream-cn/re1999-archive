import { configureFileSaver } from "@app/core/adapters/fileSaver"
import { configureLive2DAdapter } from "@app/core/adapters/live2d"
import { configureRecognitionAdapter } from "@app/core/adapters/recognition"
import { configureSpider } from "@app/core/adapters/spider"
import { configureUpdater } from "@app/core/adapters/updater"
import { configureUtils } from "@app/core/adapters/utils"
import { configureApiClient } from "@app/core/apis/client"

import { createAndroidFileSaver } from "@/adapters/fileSaver"
import { createAndroidHttpClient } from "@/adapters/http"
import { createAndroidLive2DAdapter } from "@/adapters/live2d"
import { createAndroidRecognitionAdapter } from "@/adapters/recognition"
import { spiderConfig } from "@/adapters/spider"
import { androidUpdater } from "@/adapters/updater"
import { createAndroidUtils } from "@/adapters/utils"

/** 应用启动前初始化各项配置 */
export const bootstrap = () => {
  // 配置 API 客户端
  configureApiClient(createAndroidHttpClient(import.meta.env.VITE_APP_BASE_API))
  configureFileSaver(createAndroidFileSaver())
  configureUtils(createAndroidUtils())
  // 配置平台更新适配器，供共享 UpdateDialog 与设置页手动检查共用
  configureUpdater(androidUpdater)
  // 配置首页蜘蛛，按端提供缩放与定位
  configureSpider(spiderConfig)
  // 配置 Live2D：固定使用应用私有目录，支持 GitHub 远程检测与下载，不支持修改文件夹与桌宠
  configureLive2DAdapter(createAndroidLive2DAdapter())
  // 配置角色识别：Android 端当前使用云端整图识别，本地识别命令骨架已就绪
  configureRecognitionAdapter(createAndroidRecognitionAdapter())
}
