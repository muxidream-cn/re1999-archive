/** 浏览器端 Live2D 模型持久化的 IndexedDB 封装（无第三方依赖） */

const DB_NAME = "re1999-live2d"
const DB_VERSION = 2
const STORE_NAME = "files"
/** 本地目录句柄等元数据存储 */
const META_STORE_NAME = "meta"
/** 本地导入目录句柄键（仅支持 File System Access API 的浏览器会写入） */
const LOCAL_DIRECTORY_HANDLE_KEY = "localDirectoryHandle"

/** 根标识与相对路径之间的分隔符，避免不同根的键相互干扰 */
export const LIVE2D_STORAGE_KEY_SEPARATOR = "\u0000"

let dbPromise: Promise<IDBDatabase> | null = null

/** 获取（并在首次调用时打开）IndexedDB 数据库 */
const openDb = (): Promise<IDBDatabase> => {
  if (dbPromise) return dbPromise
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("当前浏览器不支持 IndexedDB，无法保存 Live2D 模型"))
  }
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION)
    } catch (error) {
      dbPromise = null
      reject(new Error(`打开 Live2D 本地存储失败：${error instanceof Error ? error.message : String(error)}`))
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
      if (!db.objectStoreNames.contains(META_STORE_NAME)) db.createObjectStore(META_STORE_NAME)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      dbPromise = null
      reject(new Error(`打开 Live2D 本地存储失败：${request.error?.message ?? "未知错误"}`))
    }
    request.onblocked = () => {
      dbPromise = null
      reject(new Error("打开 Live2D 本地存储被其他页面阻塞，请关闭其他标签页后重试"))
    }
  })
  return dbPromise
}

/**
 * 统一包装 IndexedDB 错误为中文提示
 * @param error
 */
const toStorageError = (error: unknown): Error => new Error(`Live2D 本地存储操作失败：${error instanceof Error ? error.message : String(error)}`)

/**
 * 在指定对象仓库上执行一次请求，写操作以事务完成为成功
 * @param mode 事务模式
 * @param run 构造请求
 * @param storeName 对象仓库名称
 */
const runRequest = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>, storeName: string = STORE_NAME): Promise<T> => {
  const db = await openDb()
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reject(toStorageError(error))
    }
    try {
      const transaction = db.transaction(storeName, mode)
      transaction.onerror = () => fail(transaction.error ?? new Error("事务执行失败"))
      transaction.onabort = () => fail(transaction.error ?? new Error("事务被中止"))
      const request = run(transaction.objectStore(storeName))
      request.onerror = () => fail(request.error ?? new Error("请求执行失败"))
      if (mode === "readonly") {
        request.onsuccess = () => {
          if (settled) return
          settled = true
          resolve(request.result)
        }
      } else {
        transaction.oncomplete = () => {
          if (settled) return
          settled = true
          resolve(request.result)
        }
      }
    } catch (error) {
      fail(error)
    }
  })
}

/**
 * 生成存储键：`${root}\u0000${relativePath}`
 * @param root
 * @param relativePath
 */
export const buildLive2DStorageKey = (root: string, relativePath: string) => `${root}${LIVE2D_STORAGE_KEY_SEPARATOR}${relativePath}`

/**
 * 某根下全部键的区间
 * @param root
 */
const rootKeyRange = (root: string) => {
  const prefix = `${root}${LIVE2D_STORAGE_KEY_SEPARATOR}`
  return IDBKeyRange.bound(prefix, `${prefix}\uffff`)
}

/**
 * 某根下指定模型目录前缀的键区间
 * @param root
 * @param modelPath
 */
const modelKeyRange = (root: string, modelPath: string) => {
  const prefix = `${root}${LIVE2D_STORAGE_KEY_SEPARATOR}${modelPath.replace(/\/+$/, "")}/`
  return IDBKeyRange.bound(prefix, `${prefix}\uffff`)
}

/**
 * 读取指定根下的缓存文件
 * @param root 已规范化的资源根标识
 * @param relativePath 已规范化的相对路径
 * @returns 文件字节；不存在时返回 null
 */
export const getFile = async (root: string, relativePath: string): Promise<Uint8Array | null> => {
  const value = await runRequest<unknown>("readonly", (store) => store.get(buildLive2DStorageKey(root, relativePath)))
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return null
}

/**
 * 写入指定根下的缓存文件（覆盖旧值）
 * @param root 已规范化的资源根标识
 * @param relativePath 已规范化的相对路径
 * @param bytes 文件字节
 */
export const putFile = async (root: string, relativePath: string, bytes: Uint8Array): Promise<void> => {
  await runRequest("readwrite", (store) => store.put(bytes, buildLive2DStorageKey(root, relativePath)))
}

/**
 * 删除某根下全部文件（用于重新导入本地目录前清理旧库）
 * @param root 已规范化的资源根标识
 */
export const deleteRootEntries = async (root: string): Promise<void> => {
  await runRequest("readwrite", (store) => store.delete(rootKeyRange(root)))
}

/**
 * 删除某根下指定模型目录前缀的全部文件
 * @param root 已规范化的资源根标识
 * @param modelPath 已规范化的模型相对目录
 */
export const deleteModelPrefix = async (root: string, modelPath: string): Promise<void> => {
  await runRequest("readwrite", (store) => store.delete(modelKeyRange(root, modelPath)))
}

/**
 * 列出某根下已保存的全部相对路径
 * @param root 已规范化的资源根标识
 */
export const listFilePaths = async (root: string): Promise<string[]> => {
  const keys = await runRequest<IDBValidKey[]>("readonly", (store) => store.getAllKeys(rootKeyRange(root)))
  const prefix = `${root}${LIVE2D_STORAGE_KEY_SEPARATOR}`
  return keys
    .map((key) => String(key))
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
}

/**
 * 扫描某根下符合 `<role>/<role>.model3.json` 或 `<repo>/<role>/<role>.model3.json` 布局的模型目录
 * @param root 已规范化的资源根标识
 * @returns 模型相对目录标识列表（已排序）
 */
export const listModelDirs = async (root: string): Promise<string[]> => {
  const paths = await listFilePaths(root)
  const models = new Set<string>()
  for (const path of paths) {
    const lower = path.toLowerCase()
    if (!lower.endsWith(".model3.json")) continue
    const slash = path.lastIndexOf("/")
    if (slash <= 0) continue
    const modelDir = path.slice(0, slash)
    const dirSlash = modelDir.lastIndexOf("/")
    const role = dirSlash >= 0 ? modelDir.slice(dirSlash + 1) : modelDir
    if (!role) continue
    if (path !== `${modelDir}/${role}.model3.json`) continue
    models.add(modelDir)
  }
  return [...models].sort()
}

/**
 * 单条存储记录的字节数估算（兼容 Uint8Array / ArrayBuffer / Blob）
 * @param value
 */
const recordByteLength = (value: unknown): number => {
  if (value instanceof Uint8Array) return value.byteLength
  if (value instanceof ArrayBuffer) return value.byteLength
  if (ArrayBuffer.isView(value)) return value.byteLength
  if (typeof Blob !== "undefined" && value instanceof Blob) return value.size
  return 0
}

/**
 * 统计 IndexedDB 中全部缓存记录，按资源根标识分组
 * @returns 各根下的文件数与总字节数（按占用从大到小排序）
 */
export const getCacheUsage = async (): Promise<Array<{ root: string; files: number; bytes: number }>> => {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const usage = new Map<string, { files: number; bytes: number }>()
    let settled = false
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reject(toStorageError(error))
    }
    try {
      const transaction = db.transaction(STORE_NAME, "readonly")
      const store = transaction.objectStore(STORE_NAME)
      const request = store.openCursor()
      request.onerror = () => fail(request.error ?? new Error("读取缓存统计失败"))
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        const key = String(cursor.primaryKey)
        const separator = key.indexOf(LIVE2D_STORAGE_KEY_SEPARATOR)
        const root = separator >= 0 ? key.slice(0, separator) : key
        const entry = usage.get(root) ?? { files: 0, bytes: 0 }
        entry.files += 1
        entry.bytes += recordByteLength(cursor.value)
        usage.set(root, entry)
        cursor.continue()
      }
      transaction.oncomplete = () => {
        if (settled) return
        settled = true
        resolve(
          [...usage.entries()]
            .map(([root, entry]) => ({ root, files: entry.files, bytes: entry.bytes }))
            .sort((left, right) => right.bytes - left.bytes)
        )
      }
      transaction.onerror = () => fail(transaction.error ?? new Error("缓存统计事务执行失败"))
      transaction.onabort = () => fail(transaction.error ?? new Error("缓存统计事务被中止"))
    } catch (error) {
      fail(error)
    }
  })
}

/**
 * 保存最近一次导入的本地目录句柄，供“重新加载”时再次读取同一目录
 * @param handle File System Access API 目录句柄
 */
export const putLocalDirectoryHandle = async (handle: unknown): Promise<void> => {
  await runRequest("readwrite", (store) => store.put(handle, LOCAL_DIRECTORY_HANDLE_KEY), META_STORE_NAME)
}

/**
 * 读取最近一次保存的本地目录句柄
 * @returns 目录句柄；不存在或浏览器不支持时返回 null
 */
export const getLocalDirectoryHandle = async <T>(): Promise<T | null> => {
  const handle = await runRequest<T | undefined>("readonly", (store) => store.get(LOCAL_DIRECTORY_HANDLE_KEY), META_STORE_NAME)
  return handle ?? null
}

/** 删除保存的本地目录句柄 */
export const deleteLocalDirectoryHandle = async (): Promise<void> => {
  await runRequest("readwrite", (store) => store.delete(LOCAL_DIRECTORY_HANDLE_KEY), META_STORE_NAME)
}

/** 远程目录列表 / 静态清单的会话级内存缓存（刷新页面后失效） */
export const remoteListingCache = new Map<string, string[]>()
