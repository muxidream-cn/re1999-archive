/** 浏览器本地导入库的固定根标识（与 app_web 适配器保持一致） */
export const WEB_LOCAL_LIVE2D_ROOT = "web-local://live2d"

/** 浏览器本地库最近一次导入的文件夹名称存储键（浏览器无法获取绝对路径，仅能取得所选目录名） */
export const WEB_LOCAL_LIVE2D_IMPORT_SOURCE_KEY = "re1999.live2d.localImportSource"

/** 读取本地库最近一次导入的文件夹名称 */
export const getLocalLive2DImportSource = (): string => {
  if (typeof localStorage === "undefined") return ""
  try {
    return localStorage.getItem(WEB_LOCAL_LIVE2D_IMPORT_SOURCE_KEY)?.trim() ?? ""
  } catch {
    return ""
  }
}

/**
 * 写入本地库最近一次导入的文件夹名称
 * @param source 文件夹名称，空字符串表示清除
 */
export const setLocalLive2DImportSource = (source: string): void => {
  if (typeof localStorage === "undefined") return
  try {
    const value = source.trim()
    if (value) localStorage.setItem(WEB_LOCAL_LIVE2D_IMPORT_SOURCE_KEY, value)
    else localStorage.removeItem(WEB_LOCAL_LIVE2D_IMPORT_SOURCE_KEY)
  } catch {
    // 无痕模式等禁用 localStorage 时忽略，仅影响导入来源展示
  }
}

/**
 * 格式化字节数为可读文本
 * @param bytes 字节数
 */
export const formatStorageBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB"]
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return index === 0 ? `${Math.round(value)} B` : `${value.toFixed(value >= 100 ? 0 : 1)} ${units[index]}`
}

/**
 * 格式化缓存时间戳为本地时间文本
 * @param timestamp 毫秒时间戳
 */
export const formatCacheTime = (timestamp: number | null): string => {
  if (!timestamp) return ""
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}
