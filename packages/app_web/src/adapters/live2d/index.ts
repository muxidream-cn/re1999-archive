import { buildGithubSourceRoot } from "@app/core/utils/live2dSource"

import { importLocalModelDirectory, reloadLocalModelDirectory } from "./local"
import {
  WEB_LOCAL_LIVE2D_ROOT,
  classifyResourceRoot,
  inspectGithubRemoteModels,
  listGithubBranches,
  listGithubDirectories,
  listGithubRemoteModelFiles,
  listRemoteModels as listRemoteModelNames,
  normalizeRelativePath,
  readRemoteFile,
  resolveGithubRepository,
  type RemoteLive2DSource,
} from "./remote"
import {
  LIVE2D_STORAGE_KEY_SEPARATOR,
  deleteLocalDirectoryHandle,
  deleteModelPrefix,
  deleteRootEntries,
  getCacheUsage,
  getFile,
  listModelDirs,
  putFile,
} from "./storage"

import type { Live2DResourceAdapter, Live2DRemoteDownloadProgress } from "@app/core/adapters/live2d"

/** 远程文件并发读取上限 */
const MAX_CONCURRENT_REMOTE_READS = 6

let activeRemoteReads = 0
const pendingRemoteReads: (() => void)[] = []

const acquireRemoteSlot = (): Promise<void> => {
  if (activeRemoteReads < MAX_CONCURRENT_REMOTE_READS) {
    activeRemoteReads += 1
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    pendingRemoteReads.push(() => {
      activeRemoteReads += 1
      resolve()
    })
  })
}

const releaseRemoteSlot = () => {
  activeRemoteReads = Math.max(0, activeRemoteReads - 1)
  const next = pendingRemoteReads.shift()
  if (next) next()
}

/**
 * 在并发上限内执行远程读取任务
 * @param task
 */
const withRemoteSlot = async <T>(task: () => Promise<T>): Promise<T> => {
  await acquireRemoteSlot()
  try {
    return await task()
  } finally {
    releaseRemoteSlot()
  }
}

/** 进行中的远程文件读取请求，按根与路径去重 */
const inflightReads = new Map<string, Promise<Uint8Array>>()

/**
 * 读取远程文件并写入 IndexedDB 缓存；缓存命中直接返回，不占用并发额度
 * @param source 已分类的远程来源
 * @param rawRelativePath 原始相对路径
 */
const readRemoteCached = async (source: RemoteLive2DSource, rawRelativePath: string): Promise<Uint8Array> => {
  const relativePath = normalizeRelativePath(rawRelativePath)
  const cached = await getFile(source.root, relativePath)
  if (cached) return cached
  const inflightKey = `${source.root}${LIVE2D_STORAGE_KEY_SEPARATOR}${relativePath}`
  const existing = inflightReads.get(inflightKey)
  if (existing) return existing
  const task = withRemoteSlot(async () => {
    const bytes = await readRemoteFile(source, relativePath)
    await putFile(source.root, relativePath, bytes)
    return bytes
  })
  inflightReads.set(inflightKey, task)
  try {
    return await task
  } finally {
    inflightReads.delete(inflightKey)
  }
}

const unsupported = (message: string): Promise<never> => Promise.reject(new Error(message))

/**
 * 按固定并发执行任务，任一任务失败时结束后抛出首个错误
 * @param items 待处理条目
 * @param concurrency 并发上限
 * @param worker 单条处理函数
 */
const runWithConcurrency = async <T>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> => {
  let cursor = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor]!
      cursor += 1
      await worker(item)
    }
  })
  await Promise.all(runners)
}

/**
 * 将 GitHub 远程角色目录完整下载到 IndexedDB 缓存
 * - 先清空该模型旧缓存，非模型入口文件先写、`.model3.json` 最后写，失败回滚清理半成品
 * @param source 已分类的 GitHub 来源
 * @param modelName 角色目录名
 * @param onProgress 下载进度回调
 */
const downloadGithubModel = async (
  source: Extract<RemoteLive2DSource, { kind: "github" }>,
  modelName: string,
  onProgress?: (progress: Live2DRemoteDownloadProgress) => void
): Promise<void> => {
  const files = await listGithubRemoteModelFiles(source, modelName)
  if (!files.length) throw new Error(`远程角色目录 ${modelName} 中未找到可下载文件`)
  const ordered = [...files].sort(
    (left, right) => Number(left.toLowerCase().endsWith(".model3.json")) - Number(right.toLowerCase().endsWith(".model3.json"))
  )
  await deleteModelPrefix(source.root, modelName)
  let completedFiles = 0
  let downloadedBytes = 0
  try {
    await runWithConcurrency(ordered, Math.min(MAX_CONCURRENT_REMOTE_READS, 4), async (relativeFile) => {
      const relativePath = normalizeRelativePath(`${modelName}/${relativeFile}`)
      const bytes = await readRemoteFile(source, relativePath)
      await putFile(source.root, relativePath, bytes)
      completedFiles += 1
      downloadedBytes += bytes.byteLength
      onProgress?.({ completedFiles, totalFiles: ordered.length, downloadedBytes, currentFile: relativeFile })
    })
  } catch (error) {
    await deleteModelPrefix(source.root, modelName).catch(() => undefined)
    throw error
  }
}

/**
 * Web 端 Live2D 资源适配器
 * - 支持 `web-local://live2d` 本地导入库、GitHub 仓库目录 URL 与带 manifest.json 的静态资源基址
 * - 远程文件按需拉取并缓存到 IndexedDB，二次加载不重复下载
 * - 不提供 GitHub 后台下载与桌面宠物能力，相关方法返回中文错误或空实现
 */
export const createWebLive2DAdapter = (): Live2DResourceAdapter => ({
  supported: true,
  storageMode: "indexeddb",
  canPickDirectory: true,
  canDownloadRemote: false,
  canUseDesktopPet: false,
  pickDirectory: () => importLocalModelDirectory(),
  reimportLocalDirectory: () => reloadLocalModelDirectory(),
  getDefaultResourcePath: async () => "",
  listModels: (root) => {
    const source = classifyResourceRoot(root)
    // GitHub 模型源只展示已点击下载到 IndexedDB 的模型；静态清单根仍按远程清单读取
    if (source.kind === "github") return listModelDirs(source.root)
    if (source.kind === "local") return listModelDirs(source.root)
    return listRemoteModelNames(source)
  },
  deleteModel: async (root, modelPath) => {
    const source = classifyResourceRoot(root)
    const normalizedModelPath = normalizeRelativePath(modelPath)
    await deleteModelPrefix(source.root, normalizedModelPath)
  },
  openResourceFolder: () => unsupported("浏览器中无法打开本地 Live2D 资源文件夹，请在设置中配置模型来源"),
  readFile: async (root, relativePath) => {
    const source = classifyResourceRoot(root)
    const normalizedPath = normalizeRelativePath(relativePath)
    if (source.kind === "local") {
      const bytes = await getFile(source.root, normalizedPath)
      if (!bytes) throw new Error(`本地模型库中缺少文件：${normalizedPath}，请重新导入模型目录`)
      return bytes
    }
    if (source.kind === "github") {
      const cached = await getFile(source.root, normalizedPath)
      if (cached) return cached
      // 未下载的文件仅回退远程读取，不自动写入 IndexedDB，避免绕开“点击下载才导入”
      return readRemoteFile(source, normalizedPath)
    }
    return readRemoteCached(source, normalizedPath)
  },
  resolveGithubRepository: (input) => resolveGithubRepository(input),
  listGithubBranches: (owner, repo) => listGithubBranches(owner, repo),
  listGithubDirectories: (owner, repo, reference, path) => listGithubDirectories(owner, repo, reference, path),
  clearSourceCache: async (source) => {
    const root = classifyResourceRoot(buildGithubSourceRoot(source)).root
    await deleteRootEntries(root)
  },
  clearResourceRootCache: async (root) => {
    const classified = classifyResourceRoot(root)
    await deleteRootEntries(classified.root)
    if (classified.root === WEB_LOCAL_LIVE2D_ROOT) await deleteLocalDirectoryHandle()
  },
  getResourceCacheUsage: () => getCacheUsage(),
  listRemoteModels: (source) => {
    const classified = classifyResourceRoot(buildGithubSourceRoot(source))
    if (classified.kind === "local") return unsupported("Web 端不支持从本地库获取远程角色列表")
    return listRemoteModelNames(classified)
  },
  inspectRemoteModels: (source) => {
    const classified = classifyResourceRoot(buildGithubSourceRoot(source))
    if (classified.kind !== "github") return unsupported("Web 端仅支持检测 GitHub 模型源")
    return inspectGithubRemoteModels(classified)
  },
  downloadRemoteModel: async (source, modelName, onProgress) => {
    const classified = classifyResourceRoot(buildGithubSourceRoot(source))
    if (classified.kind !== "github") throw new Error("Web 端仅支持从 GitHub 模型源下载模型")
    await downloadGithubModel(classified, modelName.trim(), onProgress)
  },
  startDownloadJob: () => unsupported("Web 端暂不支持后台下载 Live2D 模型，请使用远程地址或导入本地目录"),
  listDownloadJobs: () => unsupported("Web 端暂不支持读取后台下载任务"),
  getDownloadJob: () => unsupported("Web 端暂不支持读取下载任务详情"),
  resumeDownloadJob: () => unsupported("Web 端暂不支持继续下载任务"),
  cancelDownloadJob: () => unsupported("Web 端暂不支持取消下载任务"),
  subscribeDownloadEvents: async () => () => {},
  openDesktopPet: () => unsupported("浏览器中无法使用 Live2D 桌面宠物"),
  getDesktopPetSession: async () => null,
  closeDesktopPet: async () => {},
  setDesktopPetAlwaysOnTop: () => unsupported("浏览器中无法使用 Live2D 桌面宠物"),
  setDesktopPetScale: () => unsupported("浏览器中无法使用 Live2D 桌面宠物"),
  setDesktopPetLocked: () => unsupported("浏览器中无法使用 Live2D 桌面宠物"),
  setDesktopPetClickThrough: () => unsupported("浏览器中无法使用 Live2D 桌面宠物"),
  setDesktopPetPassthrough: () => unsupported("浏览器中无法使用 Live2D 桌面宠物"),
  getCursorWindowRelativePosition: async () => null,
  setDesktopPetMouseFollow: () => unsupported("浏览器中无法使用 Live2D 桌面宠物"),
  getScreenCursorPosition: async () => null,
  subscribeDesktopPetSession: async () => () => {},
  startDesktopPetDrag: () => unsupported("浏览器中无法使用 Live2D 桌面宠物"),
})
