export type BatchOperation = 'delete' | 'tag'
export type BatchResultStatus = 'success' | 'failed' | 'unknown'

export interface BatchResultRow {
  key: string
  status: BatchResultStatus
  message?: string
}

export interface BatchReceipt {
  operation: BatchOperation | 'restore'
  keys: string[]
  tags?: Record<string, string>
  rows: BatchResultRow[]
}

const unknownMessage = '结果尚未确认，请核对对象当前状态后再决定是否重试。'
const owns = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key)

export function uniqueBatchKeys(keys: readonly string[]): string[] {
  return [...new Set(keys)]
}

/** A request error, including an HTTP error, cannot establish item outcomes. */
export function unknownBatchResults(keys: readonly string[], _reason?: unknown): BatchResultRow[] {
  return uniqueBatchKeys(keys).map((key) => unknownRow(key))
}

function unknownRow(key: string): BatchResultRow {
  return { key, status: 'unknown', message: unknownMessage }
}

function resultRow(operation: BatchOperation, key: string, item: Record<string, unknown>): BatchResultRow {
  const hasError = owns(item, 'error')
  if (hasError && typeof item.error !== 'string') return unknownRow(key)
  const error = hasError ? item.error as string : ''
  if (operation === 'tag') return error ? { key, status: 'failed', message: error } : { key, status: 'success' }
  if (!owns(item, 'deleted') || typeof item.deleted !== 'boolean') return unknownRow(key)
  if (item.deleted) return error ? unknownRow(key) : { key, status: 'success' }
  return { key, status: 'failed', message: error || '服务端报告删除失败。' }
}

/** raw is the results array already unwrapped by VaultClient. */
export function normalizeBatchResults(operation: BatchOperation, keys: readonly string[], raw: unknown): BatchResultRow[] {
  const requested = uniqueBatchKeys(keys)
  if (!Array.isArray(raw)) return unknownBatchResults(requested)
  const expected = new Set(requested)
  const matched = new Map<string, Record<string, unknown>>()
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !owns(item, 'key') ||
      typeof item.key !== 'string' || !expected.has(item.key) || matched.has(item.key)) {
      return unknownBatchResults(requested)
    }
    matched.set(item.key, item as Record<string, unknown>)
  }
  return requested.map((key) => {
    const item = matched.get(key)
    return item ? resultRow(operation, key, item) : unknownRow(key)
  })
}

/** Unknown outcomes require verification and must never enter failed-only retry. */
export function failedBatchKeys(rows: readonly BatchResultRow[]): string[] {
  return uniqueBatchKeys(rows.filter((row) => row.status === 'failed').map((row) => row.key))
}
