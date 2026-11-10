import type { VaultClient } from '../../api/vault'
import { VaultApiError } from '../../api/transport'
import { uploadKey } from './uploadKey'

export interface QueuedUpload {
  name: string
  file: File
  targetKey?: string
}
export type UploadTaskState = 'pending' | 'uploading' | 'confirmed' | 'failed' | 'unknown'
export interface UploadResult {
  completed: number
  total: number
  cancelled: boolean
  failed: boolean
  error?: unknown
}
export interface UploadAttempt {
  client: Pick<VaultClient, 'upload'>
  files: QueuedUpload[]
  prefix: string
  signal: AbortSignal
  keyFor(file: File, key: string): string
  isCurrent(): boolean
  progress(completed: number): void
  taskState?(index: number, state: UploadTaskState, error?: unknown): void
}

export async function runUploadQueue(attempt: UploadAttempt): Promise<UploadResult> {
  let completed = 0
  let error: unknown
  let failed = false
  let activeIndex = -1
  try {
    for (const [index, entry] of attempt.files.entries()) {
      if (!attempt.isCurrent() || attempt.signal.aborted) break
      activeIndex = index
      const key = entry.targetKey ?? uploadKey(attempt.prefix, entry.name)
      attempt.taskState?.(index, 'uploading')
      await attempt.client.upload(key, entry.file, attempt.keyFor(entry.file, key), attempt.signal)
      completed += 1
      if (attempt.isCurrent()) {
        attempt.taskState?.(index, 'confirmed')
        attempt.progress(completed)
      }
      activeIndex = -1
    }
  } catch (reason) {
    failed = true
    error = reason
    if (activeIndex >= 0 && attempt.isCurrent()) attempt.taskState?.(activeIndex, rejectedTaskState(reason), reason)
  }
  return { completed, total: attempt.files.length, cancelled: attempt.signal.aborted, failed, error }
}

function rejectedTaskState(reason: unknown): UploadTaskState {
  if (!(reason instanceof VaultApiError)) return 'unknown'
  return reason.status >= 400 && reason.status < 500 && ![408, 409, 425].includes(reason.status) ? 'failed' : 'unknown'
}

export function uploadResultMessage(result: UploadResult): { tone: 'success' | 'danger' | 'warning'; text: string } {
  if (result.cancelled) return { tone: 'warning', text: `已停止上传队列，已确认完成 ${result.completed}/${result.total}。未发送或未确认项已保留；当前请求可能已在服务端保存，请核对文件列表后重试。` }
  if (result.failed) return { tone: 'danger', text: `已完成 ${result.completed}/${result.total}：${result.error instanceof Error ? result.error.message : '上传失败'}` }
  return { tone: 'success', text: `已上传 ${result.completed} 个文件。` }
}
