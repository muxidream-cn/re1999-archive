import { setLocalLive2DImportSource } from "@app/core/utils/live2dCache"

import { normalizeRelativePath, WEB_LOCAL_LIVE2D_ROOT } from "./remote"
import { deleteLocalDirectoryHandle, deleteRootEntries, getLocalDirectoryHandle, putFile, putLocalDirectoryHandle } from "./storage"

/** 导入时收集的模型相关文件后缀 */
const MODEL_FILE_SUFFIXES = [
  ".model3.json",
  ".moc3",
  ".cdi3.json",
  ".physics3.json",
  ".pose3.json",
  ".userdata3.json",
  ".exp3.json",
  ".motion3.json",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".bmp",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
]

const IMPORT_CONCURRENCY = 4

/** 取消目录选择后，焦点兜底判定为空结果的等待时间（目录递归枚举较慢时需留足时间） */
const PICK_ABORT_TIMEOUT_MS = 5000
/** 焦点兜底轮询 input.files 的间隔 */
const PICK_ABORT_POLL_MS = 200

interface ImportEntry {
  file: File
  relativePath: string
}

interface RawImportFile {
  file: File
  fullPath: string
}

interface DirectoryEntryLike {
  kind: "file" | "directory"
  name: string
  values?: () => AsyncIterable<DirectoryEntryLike>
  getFile?: () => Promise<File>
}

interface DirectoryHandleLike {
  name: string
  values: () => AsyncIterable<DirectoryEntryLike>
  queryPermission?: (descriptor: { mode: "read" }) => Promise<PermissionState>
  requestPermission?: (descriptor: { mode: "read" }) => Promise<PermissionState>
}

type ShowDirectoryPicker = (options?: { id?: string; mode?: "read" }) => Promise<DirectoryHandleLike>

/**
 * 是否为 Live2D 模型需要的文件类型
 * @param path
 */
const isAllowedModelFile = (path: string): boolean => {
  const lower = path.toLowerCase()
  return MODEL_FILE_SUFFIXES.some((suffix) => lower.endsWith(suffix))
}

/**
 * 是否为隐藏文件/目录或 macOS 元数据目录名
 * @param segment 路径片段
 */
const isIgnoredSegment = (segment: string): boolean => !segment || segment.startsWith(".") || segment === "__MACOSX"

/**
 * 是否属于隐藏文件/目录或 macOS 元数据目录
 * @param path
 */
const isIgnoredPath = (path: string): boolean => path.split("/").some(isIgnoredSegment)

/**
 * 将 webkitdirectory 选择得到的文件列表转换为统一结构
 * @param files 目录选择得到的文件列表
 */
const filesToRaw = (files: File[]): RawImportFile[] =>
  files.map((file) => ({
    file,
    fullPath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
  }))

/**
 * 递归收集 File System Access API 目录句柄中的模型文件
 * @param dir 目录句柄
 * @param prefix 当前目录的完整相对路径
 * @param out 收集结果
 */
const collectDirectoryHandleFiles = async (dir: DirectoryHandleLike, prefix: string, out: RawImportFile[]): Promise<void> => {
  for await (const entry of dir.values()) {
    if (isIgnoredSegment(entry.name)) continue
    const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.kind === "directory") {
      if (typeof entry.values === "function") await collectDirectoryHandleFiles(entry as DirectoryHandleLike, fullPath, out)
      continue
    }
    if (entry.kind !== "file" || typeof entry.getFile !== "function") continue
    let normalized: string
    try {
      normalized = normalizeRelativePath(fullPath)
    } catch {
      continue
    }
    if (!isAllowedModelFile(normalized)) continue
    out.push({ file: await entry.getFile(), fullPath: normalized })
  }
}

/** 通过隐藏的 webkitdirectory input 选择本地目录，返回文件列表；取消时返回 null */
const pickDirectoryFiles = (): Promise<File[] | null> =>
  new Promise((resolve, reject) => {
    const input = document.createElement("input")
    if (!("webkitdirectory" in input)) {
      reject(new Error("当前浏览器不支持选择本地文件夹，请使用桌面端 Chrome / Edge / Firefox"))
      return
    }
    input.type = "file"
    input.multiple = true
    input.setAttribute("webkitdirectory", "")
    input.style.display = "none"
    let settled = false
    let abortTimer: number | undefined
    const finish = (files: File[] | null) => {
      if (settled) return
      settled = true
      if (abortTimer !== undefined) window.clearTimeout(abortTimer)
      input.remove()
      window.removeEventListener("focus", onFocus)
      resolve(files)
    }
    const onFocus = () => {
      // 部分浏览器在取消目录选择时不触发 change/cancel，回到窗口焦点后做兜底；
      // 大目录递归枚举可能晚于焦点恢复完成，轮询等待 input.files 出现，超时仍未出现才判定取消
      const deadline = Date.now() + PICK_ABORT_TIMEOUT_MS
      const poll = () => {
        if (settled) return
        const files = input.files
        if (files?.length) {
          finish(Array.from(files))
          return
        }
        if (Date.now() >= deadline) {
          finish(null)
          return
        }
        abortTimer = window.setTimeout(poll, PICK_ABORT_POLL_MS)
      }
      abortTimer = window.setTimeout(poll, PICK_ABORT_POLL_MS)
    }
    input.addEventListener(
      "change",
      () => {
        const files = input.files ? Array.from(input.files) : []
        finish(files.length ? files : null)
      },
      { once: true }
    )
    input.addEventListener("cancel", () => finish(null), { once: true })
    window.addEventListener("focus", onFocus)
    document.body.appendChild(input)
    input.click()
  })

/**
 * 过滤模型文件并去掉所选目录的顶层文件夹名
 * - 若所选目录本身就是一个模型目录（存在 `<top>/<top>.model3.json`），保留该层目录作为模型标识
 * @param rawFiles 目录选择得到的原始文件列表
 */
const collectImportEntries = (rawFiles: RawImportFile[]): ImportEntry[] => {
  const collected: RawImportFile[] = []
  for (const raw of rawFiles) {
    let fullPath: string
    try {
      fullPath = normalizeRelativePath(raw.fullPath)
    } catch {
      continue
    }
    if (!isAllowedModelFile(fullPath) || isIgnoredPath(fullPath)) continue
    collected.push({ file: raw.file, fullPath })
  }
  if (!collected.length) return []
  const firstPath = collected[0]!.fullPath
  const topFolder = firstPath.includes("/") ? (firstPath.split("/")[0] ?? "") : ""
  const keepTopFolder = Boolean(topFolder) && collected.some((entry) => entry.fullPath === `${topFolder}/${topFolder}.model3.json`)
  return collected.map((entry) => {
    const relativePath =
      !keepTopFolder && topFolder && entry.fullPath.startsWith(`${topFolder}/`) ? entry.fullPath.slice(topFolder.length + 1) : entry.fullPath
    return { file: entry.file, relativePath }
  })
}

/**
 * 以固定并发数批量写入 IndexedDB
 * @param entries
 */
const writeEntries = async (entries: ImportEntry[]): Promise<void> => {
  let cursor = 0
  const worker = async () => {
    while (cursor < entries.length) {
      const entry = entries[cursor]!
      cursor += 1
      const bytes = new Uint8Array(await entry.file.arrayBuffer())
      await putFile(WEB_LOCAL_LIVE2D_ROOT, entry.relativePath, bytes)
    }
  }
  const workers = Array.from({ length: Math.min(IMPORT_CONCURRENCY, entries.length) }, () => worker())
  await Promise.all(workers)
}

/**
 * 将原始文件列表写入本地库（整体替换），并记录来源名称与目录句柄
 * @param rawFiles 原始文件列表
 * @param importSource 导入来源目录名
 * @param handle 可复用的目录句柄（仅 File System Access API 导入时提供）
 */
const writeLocalLibrary = async (rawFiles: RawImportFile[], importSource: string, handle?: DirectoryHandleLike): Promise<string> => {
  const entries = collectImportEntries(rawFiles)
  if (!entries.length) {
    throw new Error("所选目录中未发现可用的 Live2D 模型文件（.model3.json、.moc3、纹理或音频等）")
  }
  try {
    await deleteRootEntries(WEB_LOCAL_LIVE2D_ROOT)
    await writeEntries(entries)
  } catch (error) {
    await deleteRootEntries(WEB_LOCAL_LIVE2D_ROOT).catch(() => undefined)
    setLocalLive2DImportSource("")
    throw new Error(`导入本地模型失败：${error instanceof Error ? error.message : String(error)}`)
  }
  setLocalLive2DImportSource(importSource)
  try {
    if (handle) await putLocalDirectoryHandle(handle)
    else await deleteLocalDirectoryHandle()
  } catch (error) {
    console.warn("保存本地目录句柄失败，重新加载需重新选择目录:", error)
    await deleteLocalDirectoryHandle().catch(() => undefined)
  }
  return WEB_LOCAL_LIVE2D_ROOT
}

/**
 * 从目录句柄读取全部模型文件并写入本地库
 * @param handle 目录句柄
 */
const importFromHandle = async (handle: DirectoryHandleLike): Promise<string> => {
  if (typeof handle.values !== "function") throw new Error("目录句柄不可用，请重新选择本地文件夹")
  const rawFiles: RawImportFile[] = []
  await collectDirectoryHandleFiles(handle, handle.name, rawFiles)
  return writeLocalLibrary(rawFiles, handle.name, handle)
}

/**
 * 让用户选择本地目录并导入到浏览器本地库
 * - 优先使用 File System Access API 以持久化目录句柄，支持后续「重新加载」同一目录
 * - 不可用时回退到 webkitdirectory input；此时无法自动重读原目录
 * - 仅收集模型相关文件，忽略隐藏文件与 __MACOSX；导入前清空旧的本地库
 * @returns 固定根标识 `web-local://live2d`；用户取消时返回 null
 */
export const importLocalModelDirectory = async (): Promise<string | null> => {
  const pickerHost = typeof window === "undefined" ? null : (window as unknown as { showDirectoryPicker?: ShowDirectoryPicker })
  let handle: DirectoryHandleLike | null = null
  if (pickerHost && typeof pickerHost.showDirectoryPicker === "function") {
    try {
      handle = await pickerHost.showDirectoryPicker({ id: "re1999-live2d-local", mode: "read" })
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return null
      console.warn("目录选择器不可用，回退到文件选择器:", error)
    }
  }
  if (handle) return importFromHandle(handle)

  const files = await pickDirectoryFiles()
  if (!files) return null
  const rawFiles = filesToRaw(files)
  // 浏览器仅暴露所选文件夹名（webkitRelativePath 首段），记录用于展示导入来源
  const firstPath = rawFiles[0]?.fullPath ?? ""
  const importSource = firstPath.split("/").find(Boolean) ?? ""
  return writeLocalLibrary(rawFiles, importSource)
}

/**
 * 重新读取上次导入的本地目录并整体刷新本地库
 * @returns 固定根标识；未保存目录句柄（不支持 File System Access API 或旧导入）时返回 null
 */
export const reloadLocalModelDirectory = async (): Promise<string | null> => {
  const handle = await getLocalDirectoryHandle<DirectoryHandleLike>()
  if (!handle || typeof handle.values !== "function") return null
  if (typeof handle.queryPermission === "function") {
    let state = await handle.queryPermission({ mode: "read" })
    if (state !== "granted" && typeof handle.requestPermission === "function") {
      state = await handle.requestPermission({ mode: "read" })
    }
    if (state !== "granted") throw new Error("未获得上次导入目录的读取权限，请点击「导入」重新选择文件夹并授权")
  }
  return importFromHandle(handle)
}
