import { describe, expect, it } from 'vitest'
import {
  failedBatchKeys,
  normalizeBatchResults,
  uniqueBatchKeys,
  unknownBatchResults,
  type BatchOperation,
} from './batchResults'

describe('batch result identity', () => {
  it('preserves exact opaque keys, request order, and first occurrence while matching out-of-order rows', () => {
    const keys = [' docs/100%+资料 ', '__proto__', 'constructor', 'toString', ' docs/100%+资料 ', 'a%2Fb', 'a/b', '']
    const raw = [...new Set(keys)].reverse().map((key) => ({ key, deleted: true }))
    expect(uniqueBatchKeys(keys)).toEqual(keys.filter((_, index) => index !== 4))
    expect(normalizeBatchResults('delete', keys, raw)).toEqual(uniqueBatchKeys(keys).map((key) => ({ key, status: 'success' })))
  })

  it('does not trim or alias a differently cased, encoded, or spaced response key', () => {
    for (const key of ['file', 'File ', 'File%20', 'file ']) {
      const rows = normalizeBatchResults('tag', ['File'], [{ key }])
      expect(rows).toEqual(unknownBatchResults(['File']))
    }
  })

  it('marks only omitted requested items unknown and keeps confirmed neighbours', () => {
    const rows = normalizeBatchResults('delete', ['first', 'missing', 'failed'], [
      { key: 'failed', deleted: false, error: 'retention lock' }, { key: 'first', deleted: true },
    ])
    expect(rows).toEqual([
      { key: 'first', status: 'success' }, ...unknownBatchResults(['missing']),
      { key: 'failed', status: 'failed', message: 'retention lock' },
    ])
  })

  it.each<BatchOperation>(['delete', 'tag'])('rejects an ambiguous whole %s receipt rather than trusting a valid prefix', (operation) => {
    const valid = { key: 'first', deleted: true }
    const invalidReceipts: unknown[] = [
      undefined, null, false, 'results', {}, { results: [valid] },
      [valid, valid], [valid, { key: 'extra', deleted: true }], [valid, {}],
      [valid, { key: 1 }], [valid, { key: null }], [valid, null], [valid, []],
      [valid, Object.create({ key: 'second', deleted: true })],
    ]
    for (const receipt of invalidReceipts) {
      expect(normalizeBatchResults(operation, ['first', 'second'], receipt)).toEqual(unknownBatchResults(['first', 'second']))
    }
  })

  it('accepts own properties on null-prototype results and does not mutate frozen inputs', () => {
    const key = '__proto__'
    const item = Object.freeze(Object.assign(Object.create(null), { key, deleted: true }))
    const keys = Object.freeze([key, key])
    const raw = Object.freeze([item])
    expect(normalizeBatchResults('delete', keys, raw)).toEqual([{ key, status: 'success' }])
    expect(keys).toEqual([key, key])
    expect(raw).toHaveLength(1)
  })

  it('does not classify an empty results array as success for requested items', () => {
    expect(normalizeBatchResults('tag', ['first', 'second'], [])).toEqual(unknownBatchResults(['first', 'second']))
    expect(normalizeBatchResults('delete', [], [])).toEqual([])
  })
})

describe('delete result evidence', () => {
  it('accepts boolean success only without a contradictory nonempty error', () => {
    expect(normalizeBatchResults('delete', ['first', 'second'], [
      { key: 'first', deleted: true }, { key: 'second', deleted: true, error: '' },
    ])).toEqual([{ key: 'first', status: 'success' }, { key: 'second', status: 'success' }])
    for (const error of ['failed after deleting', ' ']) {
      expect(normalizeBatchResults('delete', ['first'], [{ key: 'first', deleted: true, error }])).toEqual(unknownBatchResults(['first']))
    }
  })

  it('uses failed for explicit false and preserves a string reason or provides a fallback', () => {
    const rows = normalizeBatchResults('delete', ['reason', 'absent', 'empty', 'whitespace'], [
      { key: 'reason', deleted: false, error: '对象仍被保留' },
      { key: 'absent', deleted: false }, { key: 'empty', deleted: false, error: '' },
      { key: 'whitespace', deleted: false, error: ' ' },
    ])
    expect(rows).toEqual([
      { key: 'reason', status: 'failed', message: '对象仍被保留' },
      { key: 'absent', status: 'failed', message: '服务端报告删除失败。' },
      { key: 'empty', status: 'failed', message: '服务端报告删除失败。' },
      { key: 'whitespace', status: 'failed', message: ' ' },
    ])
  })

  it.each([undefined, null, 0, 1, 'true', 'false', {}, []])('keeps a nonboolean deleted=%j unknown without invalidating valid rows', (deleted) => {
    const rows = normalizeBatchResults('delete', ['invalid', 'valid'], [
      { key: 'invalid', deleted }, { key: 'valid', deleted: true },
    ])
    expect(rows).toEqual([...unknownBatchResults(['invalid']), { key: 'valid', status: 'success' }])
  })

  it('does not trust an inherited deleted flag', () => {
    const item = Object.assign(Object.create({ deleted: true }), { key: 'first' })
    expect(normalizeBatchResults('delete', ['first'], [item])).toEqual(unknownBatchResults(['first']))
  })
})

describe('tag result evidence', () => {
  it('accepts absent or empty error as success and nonempty strings as failed without trimming', () => {
    expect(normalizeBatchResults('tag', ['absent', 'empty', 'failed', 'space'], [
      { key: 'absent' }, { key: 'empty', error: '' },
      { key: 'failed', error: 'permission denied' }, { key: 'space', error: ' ' },
    ])).toEqual([
      { key: 'absent', status: 'success' }, { key: 'empty', status: 'success' },
      { key: 'failed', status: 'failed', message: 'permission denied' },
      { key: 'space', status: 'failed', message: ' ' },
    ])
  })

  it.each<BatchOperation>(['delete', 'tag'])('does not turn nonstring %s errors into success or failed', (operation) => {
    for (const error of [undefined, null, false, 0, {}, []]) {
      const rows = normalizeBatchResults(operation, ['invalid', 'valid'], [
        { key: 'invalid', deleted: true, error }, { key: 'valid', deleted: true },
      ])
      expect(rows).toEqual([...unknownBatchResults(['invalid']), { key: 'valid', status: 'success' }])
    }
  })
})

describe('unconfirmed requests and explicit failed selection', () => {
  it('keeps all items unknown for every whole-request error and never echoes raw diagnostics', () => {
    for (const reason of [new Error('secret signed URL'), { status: 400 }, { status: 403 }, { status: 500 }, 'secret password']) {
      const rows = unknownBatchResults(['first', 'second', 'first'], reason)
      expect(rows).toHaveLength(2)
      expect(rows.every((row) => row.status === 'unknown')).toBe(true)
      expect(JSON.stringify(rows)).not.toContain('secret')
      expect(rows.every((row) => row.message?.includes('核对对象当前状态'))).toBe(true)
    }
  })

  it('selects only explicit failures in receipt order, never unknown or successful items', () => {
    const rows = normalizeBatchResults('delete', ['success', 'failed', 'unknown'], [
      { key: 'success', deleted: true }, { key: 'failed', deleted: false, error: 'locked' },
    ])
    expect(failedBatchKeys([...rows, { key: 'failed', status: 'failed' }])).toEqual(['failed'])
    expect(failedBatchKeys(unknownBatchResults(['first']))).toEqual([])
  })
})
