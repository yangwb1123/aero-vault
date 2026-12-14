import { describe, expect, it } from 'vitest'
import type { VaultObject } from '../../api/vault'
import { fileSortModes, isFileSortMode, sortLoadedFiles } from './fileSort'

function object(key: string, size: unknown = 1, updated: unknown = '2026-11-16T00:00:00Z'): VaultObject {
  return { key, bucket: 'default', size: size as number, updated_at: updated as string,
    created_at: '2026-11-16T00:00:00Z', etag: key, backend: 'local' }
}

const keys = (objects: readonly VaultObject[]) => objects.map((item) => item.key)

describe('loaded file sort modes and ownership', () => {
  it('accepts exactly the seven supported modes without coercion or normalization', () => {
    expect(fileSortModes).toEqual(['server', 'key-asc', 'key-desc', 'size-asc', 'size-desc', 'updated-desc', 'updated-asc'])
    for (const mode of fileSortModes) expect(isFileSortMode(mode)).toBe(true)
    for (const mode of [null, undefined, 0, {}, [], '', 'key', 'KEY-ASC', ' key-asc', 'server ', '__proto__']) {
      expect(isFileSortMode(mode)).toBe(false)
    }
  })

  it('restores the original merged server order from its input after another display sort', () => {
    const input = [object('z'), object('a'), object('m')]
    expect(keys(sortLoadedFiles(input, 'key-asc'))).toEqual(['a', 'm', 'z'])
    const restored = sortLoadedFiles(input, 'server')
    expect(restored).toEqual(input)
    expect(restored).not.toBe(input)
    expect(restored.every((item, index) => item === input[index])).toBe(true)
  })

  it.each(fileSortModes)('copies an empty input for %s', (mode) => {
    const input: VaultObject[] = []
    const sorted = sortLoadedFiles(input, mode)
    expect(sorted).toEqual([])
    expect(sorted).not.toBe(input)
  })

  it.each(fileSortModes)('does not mutate arrays or object fields while sorting %s', (mode) => {
    const first = Object.freeze({ ...object('z', 2), metadata: Object.freeze({ label: 'original' }) })
    const second = Object.freeze(object('a', 1))
    const input = Object.freeze([first, second])
    const sorted = sortLoadedFiles(input, mode)
    expect(sorted).not.toBe(input)
    expect(new Set(sorted)).toEqual(new Set(input))
    expect(input).toEqual([first, second])
    expect(input[0].key).toBe('z')
    expect(first.metadata).toEqual({ label: 'original' })
  })
})

describe('literal Key ordering', () => {
  it('uses deterministic original JS string order including whitespace, slash escapes, case and Unicode', () => {
    const ordered = [' b', '%2F', 'A', 'B', 'a', 'a ', 'a%2Fb', 'a+b', 'a/b', 'e\u0301', 'é', '资料']
    const input = [...ordered].reverse().map((key) => object(key))
    expect(keys(sortLoadedFiles(input, 'key-asc'))).toEqual(ordered)
    expect(keys(sortLoadedFiles(input, 'key-desc'))).toEqual([...ordered].reverse())
  })

  it.each(['key-asc', 'key-desc'] as const)('retains input order for identical keys in %s', (mode) => {
    const first = { ...object('same', 100), etag: 'first' }
    const second = { ...object('same', 0), etag: 'second' }
    expect(sortLoadedFiles([first, second], mode)).toEqual([first, second])
  })
})

describe('size ordering', () => {
  it('places invalid sizes last in both directions and treats zero as a valid size', () => {
    const invalid = [NaN, Infinity, -Infinity, -1, '3', undefined, null]
      .map((size, index) => object(`invalid-${index}`, size))
    // Explicitly assign undefined: the fixture default otherwise supplies 1.
    invalid[5].size = undefined as unknown as number
    const input = [invalid[0], object('large', 20), invalid[1], object('zero', 0), object('small', 2), ...invalid.slice(2)]
    expect(keys(sortLoadedFiles(input, 'size-asc'))).toEqual(['zero', 'small', 'large', ...keys(invalid)])
    expect(keys(sortLoadedFiles(input, 'size-desc'))).toEqual(['large', 'small', 'zero', ...keys(invalid)])
  })

  it.each(['size-asc', 'size-desc'] as const)('retains size ties and invalid ties without a Key tiebreak in %s', (mode) => {
    const input = [object('z-first', 2), object('a-second', 2), object('z-invalid', -1), object('a-invalid', NaN)]
    expect(sortLoadedFiles(input, mode)).toEqual(input)
    expect(sortLoadedFiles([object('z-zero', -0), object('a-zero', 0)], mode).map((item) => item.key)).toEqual(['z-zero', 'a-zero'])
  })
})

describe('updated time ordering at Date.parse precision', () => {
  it('places invalid dates last in both directions while accepting finite zero and negative epoch times', () => {
    const invalid = ['', 'not-a-date', ' ', null, 0, undefined].map((time, index) => object(`invalid-${index}`, 1, time))
    invalid[5].updated_at = undefined as unknown as string
    const input = [invalid[0], object('newer', 1, '2026-11-16T00:00:00Z'), invalid[1],
      object('epoch', 1, '1970-01-01T00:00:00Z'), object('older', 1, '1969-12-31T23:59:59Z'), ...invalid.slice(2)]
    expect(keys(sortLoadedFiles(input, 'updated-asc'))).toEqual(['older', 'epoch', 'newer', ...keys(invalid)])
    expect(keys(sortLoadedFiles(input, 'updated-desc'))).toEqual(['newer', 'epoch', 'older', ...keys(invalid)])
  })

  it.each(['updated-asc', 'updated-desc'] as const)('keeps equal milliseconds stable without claiming nanosecond ordering in %s', (mode) => {
    const first = object('z-first', 1, '2026-11-16T00:00:00.123999999Z')
    const second = object('a-second', 1, '2026-11-16T00:00:00.123000001Z')
    const offset = object('m-third', 1, '2026-11-16T01:00:00.123+01:00')
    expect(Date.parse(first.updated_at)).toBe(Date.parse(second.updated_at))
    expect(Date.parse(first.updated_at)).toBe(Date.parse(offset.updated_at))
    expect(sortLoadedFiles([first, second, offset], mode)).toEqual([first, second, offset])
  })
})
