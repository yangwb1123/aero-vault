export type RecordKind = 'tags' | 'metadata'

export interface RecordField {
  id: number
  key: string
  value: string
}

export function readStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.values(value).some((item) => typeof item !== 'string')) {
    throw new Error('服务端返回的键值数据不可用，请重新读取。')
  }
  return Object.fromEntries(Object.entries(value))
}

export function fieldsToRecord(fields: RecordField[]): Record<string, string> {
  const seen = new Set<string>()
  for (const field of fields) {
    if (typeof field.key !== 'string' || typeof field.value !== 'string') throw new Error('键和值都必须是字符串。')
    if (seen.has(field.key)) throw new Error('存在重复键，请分别修改或删除重复行。')
    seen.add(field.key)
  }
  return Object.fromEntries(fields.map(({ key, value }) => [key, value]))
}

export function validateRecord(record: Record<string, string>, kind: RecordKind): void {
  if (kind !== 'metadata') return
  const encoder = new TextEncoder()
  let total = 0
  for (const [key, value] of Object.entries(record)) {
    if (key.toLowerCase().startsWith('_aero_')) throw new Error('元数据中的 _aero_ 字段由系统保留，不能修改。')
    const keyBytes = encoder.encode(key).length
    const valueBytes = encoder.encode(value).length
    if (keyBytes > 256) throw new Error('元数据的单个键不能超过 256 字节（UTF-8）。')
    if (valueBytes > 65536) throw new Error('元数据的单个值不能超过 64 KiB（UTF-8）。')
    total += keyBytes + valueBytes
  }
  if (total > 65536) throw new Error('元数据的键和值合计不能超过 64 KiB（UTF-8）。')
}

export function recordChanges(before: Record<string, string>, after: Record<string, string>) {
  const owns = (record: Record<string, string>, key: string) => Object.prototype.hasOwnProperty.call(record, key)
  return {
    added: Object.keys(after).filter((key) => !owns(before, key)),
    changed: Object.keys(after).filter((key) => owns(before, key) && before[key] !== after[key]),
    removed: Object.keys(before).filter((key) => !owns(after, key)),
  }
}

export function sameRecord(before: Record<string, string>, after: Record<string, string>): boolean {
  const changes = recordChanges(before, after)
  return changes.added.length + changes.changed.length + changes.removed.length === 0
}

export function fieldsAreDirty(fields: RecordField[], baseline?: Record<string, string>): boolean {
  if (!baseline) return false
  try { return !sameRecord(baseline, fieldsToRecord(fields)) } catch { return true }
}
