import type { RecognitionImageRequest } from "@app/core/adapters/recognition"

/** 支持上传的图片扩展名（与 core hook 与服务端校验一致） */
const ALLOWED_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "bmp", "gif"])

/** 已注册的 Web 图片：虚拟路径 -> 原始 File 与预览 ObjectURL */
const imageRegistry = new Map<string, { file: File; objectUrl: string }>()
let sequence = 0

/**
 * 判断文件名是否为受支持的图片
 * @param name 文件名
 */
export const isSupportedImageName = (name: string): boolean => {
  const index = name.lastIndexOf(".")
  return index >= 0 && ALLOWED_IMAGE_EXTENSIONS.has(name.slice(index + 1).toLowerCase())
}

/**
 * 从文件列表中取出全部受支持的图片
 * @param files 文件列表
 */
export const supportedImages = (files: FileList | File[] | null): File[] => {
  if (!files) return []
  return Array.from(files).filter((file) => isSupportedImageName(file.name))
}

/**
 * 注册一批本地 File 并返回供 core hook 使用的虚拟路径
 * - 路径末尾保留真实扩展名（URL 编码后仍以 .png 等结尾），以通过 core 侧扩展名校验
 * - 每次注册新图片会释放此前的 ObjectURL，避免内存泄漏
 * @param files 本地图片文件列表
 */
export const registerImageFiles = (files: File[]): string[] => {
  releaseAllImageFiles()
  return files.map((file) => {
    const path = `web-image/${Date.now().toString(36)}-${++sequence}/${encodeURIComponent(file.name)}`
    imageRegistry.set(path, { file, objectUrl: URL.createObjectURL(file) })
    return path
  })
}

/**
 * 注册单张本地 File 并返回虚拟路径
 * @param file 本地图片文件
 */
export const registerImageFile = (file: File): string => registerImageFiles([file])[0] ?? ""

/**
 * 读取虚拟路径对应的预览地址
 * @param path 虚拟路径
 */
export const getImagePreviewUrl = (path: string): string => imageRegistry.get(path)?.objectUrl ?? ""

/**
 * 读取虚拟路径对应的图片原始字节，供云端整图上传
 * @param path 虚拟路径
 */
export const readImageFile = async (path: string): Promise<RecognitionImageRequest> => {
  const entry = imageRegistry.get(path)
  if (!entry) throw new Error("图片已失效，请重新选择图片")
  return { fileName: entry.file.name, bytes: new Uint8Array(await entry.file.arrayBuffer()) }
}

/** 释放全部注册图片的 ObjectURL */
export const releaseAllImageFiles = () => {
  for (const entry of imageRegistry.values()) URL.revokeObjectURL(entry.objectUrl)
  imageRegistry.clear()
}
