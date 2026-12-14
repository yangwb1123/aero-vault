import { describe, expect, it } from 'vitest'
import { createUploadIdempotencyKeyFactory } from './uploadKey'
import { blockedUploadTaskIDs, findUploadTargetConflicts } from './uploadConflicts'
import type { UploadTask } from './uploadTasks'

function task(id: number, key: string, state: UploadTask['state'] = 'pending', intentKey = `intent-${id}`): UploadTask {
  const file = new File([`bytes-${id}`], 'same.txt', { type: 'text/plain' })
  return { id, key, state, intentKey, name: file.name, size: file.size,
    entry: { file, name: file.name, size: file.size, type: file.type } }
}

describe('retained local upload target conflicts', () => {
  it('distinguishes two same-named File objects and preserves their idempotent identities', () => {
    const first = task(1, 'docs/same.txt')
    const second = task(2, 'docs/same.txt')
    const keyFor = createUploadIdempotencyKeyFactory()
    first.intentKey = keyFor(first.entry!.file, first.key)
    second.intentKey = keyFor(second.entry!.file, second.key)
    expect(first.entry!.file).not.toBe(second.entry!.file)
    expect(first.intentKey).not.toBe(second.intentKey)
    const conflicts = findUploadTargetConflicts([first, second])
    expect(conflicts).toEqual([{ key: 'docs/same.txt', tasks: [first, second] }])
    expect(keyFor(first.entry!.file, first.key)).toBe(first.intentKey)
    expect(keyFor(second.entry!.file, second.key)).toBe(second.intentKey)
  })

  it.each<UploadTask['state']>(['pending', 'uploading', 'failed', 'unknown'])('includes a retained %s task when a new intent has the same fixed target', (state) => {
    const retained = task(1, 'old-prefix/same.txt', state)
    const selected = task(2, 'old-prefix/same.txt')
    const unrelated = task(3, 'new-prefix/unique.txt')
    expect(findUploadTargetConflicts([selected, unrelated, retained])).toEqual([
      { key: 'old-prefix/same.txt', tasks: [selected, retained] },
    ])
    expect(blockedUploadTaskIDs(findUploadTargetConflicts([selected, unrelated, retained]))).toEqual(new Set([1, 2]))
  })

  it('finds conflicting old failed and uncertain tasks even when neither belongs to the current selection', () => {
    const failed = task(1, 'old/same.txt', 'failed')
    const unknown = task(2, 'old/same.txt', 'unknown')
    const current = task(3, 'new/unique.txt')
    const conflicts = findUploadTargetConflicts([current, unknown, failed])
    expect(conflicts).toEqual([{ key: 'old/same.txt', tasks: [unknown, failed] }])
    expect(blockedUploadTaskIDs(conflicts).has(current.id)).toBe(false)
  })

  it('excludes confirmed history even before File release and excludes every row without a File entry', () => {
    const current = task(1, 'docs/same.txt')
    const confirmedWithFile = task(2, current.key, 'confirmed')
    const noEntry = (['pending', 'uploading', 'failed', 'unknown', 'confirmed'] as const)
      .map((state, index) => ({ ...task(index + 3, current.key, state), entry: undefined }))
    expect(findUploadTargetConflicts([current, confirmedWithFile, ...noEntry])).toEqual([])
    expect(blockedUploadTaskIDs([])).toEqual(new Set())
  })

  it('does not count duplicate representatives of the same File and target intent as a conflict', () => {
    const original = task(1, 'docs/same.txt')
    const duplicate = { ...original, id: 2, state: 'unknown' as const }
    expect(findUploadTargetConflicts([original, duplicate, original])).toEqual([])
  })

  it('blocks every representative ID when a second distinct intent conflicts with a duplicated intent', () => {
    const first = task(1, 'docs/same.txt')
    const duplicate = { ...first, id: 2, state: 'failed' as const }
    const otherIntent = task(3, 'docs/same.txt')
    const unique = task(4, 'docs/unique.txt')
    const conflicts = findUploadTargetConflicts([first, duplicate, otherIntent, unique])
    expect(conflicts).toEqual([{ key: first.key, tasks: [first, duplicate, otherIntent] }])
    expect(blockedUploadTaskIDs(conflicts)).toEqual(new Set([1, 2, 3]))
  })

  it('does not merge exact keys that differ in whitespace, escapes, Unicode normalization, plus signs or case', () => {
    const keys = [' same.txt', 'same.txt', 'same.txt ', 'Same.txt', 'a%2Fb', 'a/b', 'a+b', 'a b',
      '资料/é.txt', '资料/e\u0301.txt', '__proto__', 'constructor', 'toString']
    expect(findUploadTargetConflicts(keys.map((key, index) => task(index + 1, key)))).toEqual([])
    const conflicts = findUploadTargetConflicts(keys.flatMap((key, index) => [task(index * 2, key), task(index * 2 + 1, key)]))
    expect(conflicts.map((conflict) => conflict.key)).toEqual(keys)
    expect(conflicts.every((conflict) => conflict.tasks.length === 2)).toBe(true)
  })

  it('treats the same File selected at a different target as a separate nonconflicting intent', () => {
    const first = task(1, 'old/same.txt', 'unknown')
    const keyFor = createUploadIdempotencyKeyFactory()
    first.intentKey = keyFor(first.entry!.file, first.key)
    const second = { ...first, id: 2, key: 'new/same.txt', state: 'pending' as const,
      intentKey: keyFor(first.entry!.file, 'new/same.txt') }
    expect(first.intentKey).not.toBe(second.intentKey)
    expect(findUploadTargetConflicts([first, second])).toEqual([])
  })

  it('preserves first-seen group and task order without mutating frozen source tasks or arrays', () => {
    const first = Object.freeze(task(1, 'b.txt'))
    const second = Object.freeze(task(2, 'a.txt'))
    const third = Object.freeze(task(3, 'b.txt', 'unknown'))
    const fourth = Object.freeze(task(4, 'a.txt', 'failed'))
    const source = Object.freeze([first, second, third, fourth])
    const conflicts = findUploadTargetConflicts(source)
    expect(conflicts).toEqual([{ key: 'b.txt', tasks: [first, third] }, { key: 'a.txt', tasks: [second, fourth] }])
    expect(conflicts[0].tasks[0]).toBe(first)
    expect(source.map((item) => item.id)).toEqual([1, 2, 3, 4])
    expect(source.map((item) => item.state)).toEqual(['pending', 'pending', 'unknown', 'failed'])
    expect(source.every((item) => item.entry?.file instanceof File)).toBe(true)
  })
})
