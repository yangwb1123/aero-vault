import { describe, expect, it } from 'vitest'
import type { ObjectVersion } from '../../api/objects'
import { availableComparisonVersions, comparisonAvailable, makeVersionComparison } from './versionComparison'

function version(version_id: string, overrides: Partial<ObjectVersion> = {}): ObjectVersion {
  return { version_id, size: 12, etag: `etag-${version_id}`, updated_at: '2026-11-16T00:00:00Z', ...overrides }
}

describe('comparison version eligibility', () => {
  it('preserves list order, keeps soft-deleted and locked versions, and excludes empty IDs or delete markers', () => {
    const input = [version('older'), version(''), version('soft', { deleted_at: '2026-11-15T00:00:00Z' }),
      version('marker', { is_delete_marker: true }), version('locked', { locked_until: '2036-01-01T00:00:00Z' }),
      version('newer', { updated_at: '2026-11-17T00:00:00Z' })]
    const available = availableComparisonVersions(input)
    expect(available).toEqual([input[0], input[2], input[4], input[5]])
    expect(available).not.toBe(input)
    expect(available[0]).toBe(input[0])
  })

  it('excludes the entire duplicate-ID group including a duplicate that is a delete marker', () => {
    const input = [version('duplicate'), version('only'), version('duplicate'),
      version('mixed'), version('mixed', { is_delete_marker: true }), version('last')]
    expect(availableComparisonVersions(input).map((item) => item.version_id)).toEqual(['only', 'last'])
    expect(makeVersionComparison(input, 'duplicate', 'only')).toBeUndefined()
    expect(makeVersionComparison(input, 'only', 'mixed')).toBeUndefined()
  })

  it('matches opaque IDs exactly without trimming, decoding, case folding or URL parsing', () => {
    const ids = ['v%2F1', 'v/1', 'V/1', ' v/1 ', ' ', 'https://example.invalid/v?x=1#part', '__proto__', 'constructor']
    const input = ids.map((id) => version(id))
    expect(availableComparisonVersions(input).map((item) => item.version_id)).toEqual(ids)
    for (const id of ids.slice(1)) {
      const pair = makeVersionComparison(input, ids[0], id)
      expect(pair?.left.version_id).toBe(ids[0])
      expect(pair?.right.version_id).toBe(id)
    }
    expect(makeVersionComparison([version('v%2F1'), version('second')], 'v/1', 'second')).toBeUndefined()
    expect(makeVersionComparison([version(' V '), version('second')], 'V', 'second')).toBeUndefined()
  })

  it('does not accept malformed nonstring IDs as an empty or coerced choice', () => {
    const input = [version(null as unknown as string), version(1 as unknown as string), version('valid')]
    expect(availableComparisonVersions(input)).toEqual([input[2]])
    expect(makeVersionComparison(input, 1 as unknown as string, 'valid')).toBeUndefined()
  })

  it('returns no comparison options for an empty list', () => {
    const input: ObjectVersion[] = []
    expect(availableComparisonVersions(input)).toEqual([])
    expect(availableComparisonVersions(input)).not.toBe(input)
    expect(makeVersionComparison(input, 'first', 'second')).toBeUndefined()
  })
})

describe('explicit comparison snapshots', () => {
  it.each([
    ['', 'second'], ['first', ''], ['first', 'first'], ['absent', 'second'], ['first', 'absent'],
  ])('requires distinct, nonempty and currently eligible IDs: %j / %j', (left, right) => {
    expect(makeVersionComparison([version('first'), version('second')], left, right)).toBeUndefined()
  })

  it('preserves left/right choice independently of list order and does not infer a current version', () => {
    const input = [version('older', { updated_at: '2025-01-01T00:00:00Z' }), version('newer')]
    const pair = makeVersionComparison(input, 'newer', 'older')!
    expect(pair.left).toEqual(input[1])
    expect(pair.right).toEqual(input[0])
    expect(Object.keys(pair).sort()).toEqual(['left', 'right'])
    expect(Object.keys(pair.left).sort()).toEqual(Object.keys(input[1]).sort())
    expect(Object.keys(pair.right).sort()).toEqual(Object.keys(input[0]).sort())
  })

  it('clones both complete list records and keeps snapshots independent of later record mutations', () => {
    const input = [version('left', { content_type: 'text/plain', deleted_at: '2026-11-15T00:00:00Z' }),
      version('right', { locked_until: '2036-01-01T00:00:00Z', is_delete_marker: false })]
    const pair = makeVersionComparison(input, 'left', 'right')!
    expect(pair.left).not.toBe(input[0])
    expect(pair.right).not.toBe(input[1])
    input[0].size = 99
    input[1].etag = 'changed'
    expect(pair.left.size).toBe(12)
    expect(pair.right.etag).toBe('etag-right')
    pair.left.content_type = 'changed locally'
    expect(input[0].content_type).toBe('text/plain')
  })

  it('does not mutate frozen arrays or records during eligibility and snapshot construction', () => {
    const first = Object.freeze(version('first'))
    const second = Object.freeze(version('second', { locked_until: '2036-01-01T00:00:00Z' }))
    const input = Object.freeze([second, first])
    expect(availableComparisonVersions(input)).toEqual([second, first])
    const pair = makeVersionComparison(input, 'first', 'second')!
    expect(pair).toEqual({ left: first, right: second })
    expect(pair.left).not.toBe(first)
    expect(pair.right).not.toBe(second)
    expect(input).toEqual([second, first])
  })
})

describe('current comparison eligibility', () => {
  it('checks the pair IDs only and retains the original snapshots when current attributes change', () => {
    const original = [version('first'), version('second')]
    const pair = makeVersionComparison(original, 'second', 'first')!
    const current = [version('first', { etag: 'new-etag', size: 99 }), version('second', { locked_until: '2036-01-01T00:00:00Z' })]
    expect(comparisonAvailable(current, pair)).toBe(true)
    expect(pair.left).toEqual(original[1])
    expect(pair.right).toEqual(original[0])
  })

  it('invalidates missing, duplicate or marker versions and does not alias a changed opaque ID', () => {
    const pair = makeVersionComparison([version('v%2F1'), version('second')], 'v%2F1', 'second')!
    for (const current of [
      [version('second')], [version('v/1'), version('second')],
      [version('v%2F1'), version('v%2F1'), version('second')],
      [version('v%2F1', { is_delete_marker: true }), version('second')],
      [version('v%2F1'), version('second'), version('second', { is_delete_marker: true })],
    ]) expect(comparisonAvailable(current, pair)).toBe(false)
    expect(comparisonAvailable([], undefined)).toBe(false)
    expect(comparisonAvailable([version('first')], { left: version('first'), right: version('first') })).toBe(false)
  })
})
