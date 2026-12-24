// 此文件为其他仓库的公共vite配置，与core仓库无关
import { createReadStream, existsSync, statSync } from "node:fs"
import { cp, mkdir, readdir } from "node:fs/promises"
import path from "node:path"
import { URL, fileURLToPath } from "node:url"

import tailwindcss from "@tailwindcss/vite"
import vue from "@vitejs/plugin-vue"
import AutoImport from "unplugin-auto-import/vite"
import IconsResolver from "unplugin-icons/resolver"
import Icons from "unplugin-icons/vite"
import Components from "unplugin-vue-components/vite"
import { defineConfig, type Plugin } from "vite"
import { createSvgIconsPlugin } from "vite-plugin-svg-icons-ng"
import VueDevTools from "vite-plugin-vue-devtools"

export const sharedAliases = {
  "@app/core": fileURLToPath(new URL("./src", import.meta.url)),
  "@serverSchema": fileURLToPath(new URL("../../schema/server", import.meta.url)),
}

/** 共享静态资源目录：各端未在自身 public 覆盖的文件由此提供 */
const sharedPublicDir = fileURLToPath(new URL("./public", import.meta.url))

const sharedPublicMimeTypes: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".moc3": "application/octet-stream",
}

/**
 * 共享 public 条目是否允许对外提供与打包
 * @param relativePath 相对于共享 public 的路径
 * @returns live2d 目录下仅放行 Core 运行库，模型资源不随项目分发
 */
const isSharedPublicEntryAllowed = (relativePath: string): boolean => {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\/+/, "")
  if (normalized === "live2d") return true
  if (normalized.startsWith("live2d/")) return normalized === "live2d/Core" || normalized.startsWith("live2d/Core/")
  return true
}

/**
 * 解析共享 public 中可提供的文件
 * @param rawUrl 请求地址
 * @param appPublicDir 当前应用自身的 public 目录
 * @returns 文件绝对路径；不存在、越界、被排除或被应用自身 public 同名文件覆盖时返回 null
 */
const resolveSharedPublicFile = (rawUrl: string, appPublicDir: string): string | null => {
  let pathname = rawUrl.split("?")[0] ?? ""
  try {
    pathname = decodeURIComponent(pathname)
  } catch (error) {
    console.warn("解析共享 public 请求路径失败:", error)
    return null
  }
  if (!pathname || pathname === "/") return null
  if (!isSharedPublicEntryAllowed(pathname)) return null
  const target = path.resolve(sharedPublicDir, `.${pathname}`)
  if (!target.startsWith(`${sharedPublicDir}${path.sep}`)) return null
  if (!existsSync(target) || !statSync(target).isFile()) return null
  const appTarget = path.resolve(appPublicDir, `.${pathname}`)
  if (appTarget.startsWith(`${appPublicDir}${path.sep}`) && existsSync(appTarget)) return null
  return target
}

/**
 * 将共享 public 递归复制到构建输出目录
 * @param srcDir 共享 public 源目录
 * @param outDir 构建输出目录
 * @param appPublicDir 当前应用自身的 public 目录
 * @param relativeDir 当前相对目录
 */
const copySharedPublic = async (srcDir: string, outDir: string, appPublicDir: string, relativeDir = ""): Promise<void> => {
  const entries = await readdir(srcDir, { withFileTypes: true })
  await mkdir(path.join(outDir, relativeDir), { recursive: true })
  await Promise.all(
    entries.map(async (entry) => {
      const nextRelative = path.join(relativeDir, entry.name)
      if (!isSharedPublicEntryAllowed(nextRelative)) return
      const src = path.join(srcDir, entry.name)
      if (entry.isDirectory()) {
        await copySharedPublic(src, outDir, appPublicDir, nextRelative)
        return
      }
      if (!entry.isFile()) return
      const dest = path.join(outDir, nextRelative)
      // 应用自身 public 优先，且不覆盖 Vite 已复制到输出目录的同名文件
      if (existsSync(dest) || existsSync(path.join(appPublicDir, nextRelative))) return
      await cp(src, dest)
    })
  )
}

/** 将 app_core/public 作为共享静态目录接入三端 dev 与 build */
const sharedPublicPlugin = (): Plugin => {
  let appPublicDir = path.resolve(process.cwd(), "public")
  let outDir = path.resolve(process.cwd(), "dist")
  return {
    name: "app-core-shared-public",
    configResolved(config) {
      appPublicDir = path.resolve(config.root, config.publicDir || "public")
      outDir = path.resolve(config.root, config.build.outDir)
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || (req.method !== "GET" && req.method !== "HEAD")) return next()
        const file = resolveSharedPublicFile(req.url, appPublicDir)
        if (!file) return next()
        res.statusCode = 200
        res.setHeader("Content-Type", sharedPublicMimeTypes[path.extname(file).toLowerCase()] ?? "application/octet-stream")
        res.setHeader("Cache-Control", "no-cache")
        if (req.method === "HEAD") {
          res.end()
          return
        }
        createReadStream(file).on("error", next).pipe(res)
      })
    },
    async closeBundle() {
      await copySharedPublic(sharedPublicDir, outDir, appPublicDir)
    },
  }
}

/**
 * 创建不向 index.html 注入 sprite 的 SVG 图标插件
 * 插件 1.7.0 默认通过 transformIndexHtml 把整份 sprite 内联到构建产物的 index.html（inject 不支持 false），
 * 这里移除该钩子，改由各端入口 main.ts 导入 "virtual:svg-icons/register" 在运行时插入 body
 * @returns 仅提供虚拟模块的 SVG 图标插件
 */
const createSvgIconsPluginWithoutHtmlInject = (): Plugin => {
  const plugin = createSvgIconsPlugin({
    iconDirs: [path.resolve(fileURLToPath(new URL("../shared-assets/icons", import.meta.url)))],
    symbolId: "icon-[dir]-[name]",
  })
  plugin.transformIndexHtml = undefined
  return plugin
}

export const sharedConfig = defineConfig({
  server: {
    watch: {
      ignored: ["**/*.md"],
    },
  },
  plugins: [
    sharedPublicPlugin(),
    vue({
      template: {
        compilerOptions: {
          // relative-time 由 @github/relative-time-element 自行注册为原生自定义元素，需放行避免被判为未注册组件
          isCustomElement: (tag) => tag === "relative-time",
        },
      },
    }),
    VueDevTools(),
    AutoImport({
      // 自动导入 Vue 相关函数，如：ref, reactive, toRef 等
      imports: ["vue", "vue-router"],
      dts: fileURLToPath(new URL("./auto-imports.d.ts", import.meta.url)),
      resolvers: [
        // 自动导入图标组件
        IconsResolver({ prefix: "Icon" }),
      ],
    }),
    Components({
      // 自动导入components目录下的ui组件
      dirs: [path.resolve(process.cwd(), "src/components"), fileURLToPath(new URL("./src/components/ui", import.meta.url))],
      // 递归扫描子目录
      deep: true,
      // 支持的文件后缀
      extensions: ["vue"],
      // 生成类型声明文件
      dts: fileURLToPath(new URL("./components.d.ts", import.meta.url)),
      // 禁止子目录作为组件的命名空间前缀，解决此目录下的组件名对不上类型，导致无法自动导入
      // ! 但所有全局组件的命名不可重复
      directoryAsNamespace: false,
      resolvers: [
        IconsResolver({
          enabledCollections: ["lucide"], // 可选：限定只解析 lucide 集合
        }),
      ],
    }),
    Icons({
      autoInstall: true,
      compiler: "vue3",
    }),
    createSvgIconsPluginWithoutHtmlInject(),
    tailwindcss(),
  ],
  //部署在主路径使用base:“/”(默认状态)，部署在子路径则使用base:“/ProjectName/”
  //webHistory模式下不能使用相对路径base:“./”
  base: "/",
  resolve: {
    alias: sharedAliases,
    // monorepo 下同一个依赖会因 peer 解析差异被 pnpm 装成两份物理副本，两份副本各自生成自己的 Symbol，
    // 跨副本取上下文（provide/inject、store、插件注册）会失败，且生产构建下异常会被静默吞掉。
    // 这里强制这些库只解析到应用根目录的那一份。
    // 注意：vue-router 已由 app_core 独占引用（路由表与 createAppRouter 均在 app_core 内），
    // 产物里不可能出现两份，故不再列入；若将来某端重新直接 import vue-router，需要把它加回来。
    // vistaview 有模块级单例（同一时刻只允许一个实例打开）并向 body 挂载 DOM、注入全局样式，
    // 出现两份物理副本会导致实例互不可见与样式重复，必须参与去重。
    dedupe: ["vue", "pinia", "reka-ui", "@vueuse/core", "@vueuse/motion", "vistaview", "pixi.js"],
  },
  optimizeDeps: {
    // Live2D 依赖都是按需动态 import 的大包，默认的依赖扫描不一定能提前发现：
    // - pixi.js/unsafe-eval 是 pixi.js 的子路径导出（无 eval 环境的 polyfill）。不显式 include 时
    //   Vite dev 在运行期才发现它，会绕过预构建把 node_modules 里的原始 .mjs 直接发给浏览器；
    //   这些文件又 bare import 了 eventemitter3，同样未被预构建，最终因 eventemitter3 的 ESM 入口
    //   对 CJS index.js 做默认导入而报 "does not provide an export named 'default'"。
    // - easy-live2d 内部依赖 @pixi/sound（CJS/ESM 混合），也一并预构建。
    include: ["pixi.js", "pixi.js/unsafe-eval", "easy-live2d"],
  },
  // 开启并指定缓存目录，加快构建速度
  cacheDir: "node_modules/.vite",
})
