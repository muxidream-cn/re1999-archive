import { apiClient } from "@app/core/apis/client"
import { wallpaper } from "@app/core/apis/path"

import type { RecognitionCandidate, RecognitionCropRequest, RecognitionImageRequest, RecognitionResult } from "./type"

/** 角色识别接口响应体：裁切头像模式（mode=crop） */
export type CloudRecognitionCropData = {
  mode: "crop"
  candidates: RecognitionCandidate[]
  threshold: number
  scoreType: string
  modelVersion: string
}

/** 角色识别接口响应体：整图模式（mode=image） */
export type CloudRecognitionImageData = RecognitionResult & {
  mode: "image"
  modelVersion: string
}

/** 云端识别上传超时（毫秒）：整图模式包含头检测与逐头编码，给足余量 */
export const CLOUD_RECOGNITION_TIMEOUT = 60_000

/**
 * 根据文件名推断上传 MIME 类型
 * @param fileName 文件名
 */
const mimeOf = (fileName: string) => {
  const extension = fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase()
  if (extension === "png") return "image/png"
  if (extension === "gif") return "image/gif"
  if (extension === "bmp") return "image/bmp"
  if (extension === "webp") return "image/webp"
  return "image/jpeg"
}

/**
 * 调用服务端 /wallpaper/recognition 接口（multipart/form-data）
 * @param mode 识别模式：crop=仅上传裁切头像，image=上传整图
 * @param file 图片文件名与字节
 * @param topK 候选数量（可选，服务端默认 5）
 */
export const uploadCloudRecognition = async <T>(mode: "crop" | "image", file: RecognitionCropRequest, topK?: number): Promise<T> => {
  const formData = new FormData()
  formData.append("file", new Blob([new Uint8Array(file.bytes)], { type: mimeOf(file.fileName) }), file.fileName || "image.jpg")
  formData.append("mode", mode)
  if (topK !== undefined) formData.append("topK", String(topK))

  const response = await apiClient.post<T>(wallpaper.recognition, formData, { timeout: CLOUD_RECOGNITION_TIMEOUT })
  if (response.code !== 200 || !response.data) throw new Error(response.msg || "角色识别失败")
  return response.data
}

/**
 * 云端裁切头像识别：只上传裁切后的头像，返回候选角色列表
 * @param request 图片文件名与字节
 */
export const recognizeCloudCrop = async (request: RecognitionCropRequest): Promise<RecognitionCandidate[]> => {
  const data = await uploadCloudRecognition<CloudRecognitionCropData>("crop", request)
  return data.candidates
}

/**
 * 云端整图识别：上传整图，由服务端检测头部并外扩裁剪后返回完整识别结果
 * @param request 图片文件名与字节
 * @param topK 候选数量（可选，服务端默认 5）
 */
export const recognizeCloudImage = async (request: RecognitionImageRequest, topK?: number): Promise<CloudRecognitionImageData> => {
  return uploadCloudRecognition<CloudRecognitionImageData>("image", request, topK)
}
