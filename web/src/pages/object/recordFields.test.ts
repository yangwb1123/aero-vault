import { describe, expect, it } from 'vitest'
import { fieldsAreDirty, fieldsToRecord, readStringRecord, recordChanges, validateRecord } from './recordFields'

describe('literal record fields', () => {
  it('preserves empty keys, empty values, whitespace, Unicode and prototype-looking own keys', () => {
    const entries = [['', ''], [' 空白 ', ' 值\n🔐 '], ['__proto__', 'literal'], ['constructor', 'own'], ['toString', 'text']]
    const fields = entries.map(([key, value], id) => ({ id, key, value }))
    const record = fieldsToRecord(fields)
    expect(Object.entries(record)).toEqual(entries)
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype)
    expect(JSON.parse(JSON.stringify(record))).toEqual(Object.fromEntries(entries))
    expect(fieldsAreDirty(fields, readStringRecord(record))).toBe(false)
  })

  it('rejects duplicate literal keys and non-string values without silently losing rows', () => {
    expect(() => fieldsToRecord([{ id: 1, key: '', value: 'a' }, { id: 2, key: '', value: 'b' }])).toThrow('重复键')
    expect(() => fieldsToRecord([{ id: 1, key: 'key', value: 1 as unknown as string }])).toThrow('字符串')
    expect(() => readStringRecord({ key: 1 })).toThrow('服务端返回')
    expect(() => readStringRecord([])).toThrow('服务端返回')
  })

  it('distinguishes whitespace-different keys rather than trimming them', () => {
    const fields = [{ id: 1, key: 'key', value: '' }, { id: 2, key: ' key ', value: 'value' }]
    expect(Object.keys(fieldsToRecord(fields))).toEqual(['key', ' key '])
  })
})

describe('record replacement checks', () => {
  it('restricts reserved metadata case-insensitively without restricting tags', () => {
    expect(() => validateRecord({ _AeRo_field: 'value' }, 'metadata')).toThrow('系统保留')
    expect(() => validateRecord({ _AeRo_field: 'value' }, 'tags')).not.toThrow()
  })

  it('counts metadata key and value limits in UTF-8 bytes', () => {
    expect(() => validateRecord({ ['中'.repeat(85)]: 'value' }, 'metadata')).not.toThrow()
    expect(() => validateRecord({ ['中'.repeat(86)]: '' }, 'metadata')).toThrow('256 字节')
    expect(() => validateRecord({ '': 'a'.repeat(65536) }, 'metadata')).not.toThrow()
    expect(() => validateRecord({ '': 'a'.repeat(65537) }, 'metadata')).toThrow('单个值')
    expect(() => validateRecord({ a: 'a'.repeat(65535) }, 'metadata')).not.toThrow()
    expect(() => validateRecord({ a: 'a'.repeat(65536) }, 'metadata')).toThrow('合计')
    expect(() => validateRecord({ ['中'.repeat(86)]: 'a'.repeat(65537) }, 'tags')).not.toThrow()
  })

  it('reports added, changed and removed own keys including prototype names', () => {
    const before = Object.fromEntries([['__proto__', 'before'], ['gone', 'value'], ['same', 'same']])
    const after = Object.fromEntries([['__proto__', 'after'], ['constructor', 'new'], ['same', 'same']])
    expect(recordChanges(before, after)).toEqual({ added: ['constructor'], changed: ['__proto__'], removed: ['gone'] })
  })
})
