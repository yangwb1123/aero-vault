import { describe, expect, it, vi } from 'vitest'
import type { IrisFileUploadFile } from '@iris-ui-kit/react'
import { VaultApiError } from '../../api/transport'
import { createUploadIdempotencyKeyFactory } from './uploadKey'
import { runUploadQueue } from './uploadQueue'
import { finishUploadTasks, reconcileUploadTasks, removeLocalUploadTask, selectedUploadTasks } from './uploadTasks'

function entry(name: string): IrisFileUploadFile {
  const file = new File(['bytes'], name, { type: 'text/plain' })
  return { name, file, size: file.size, type: file.type }
}

describe('upload task identities and intent ownership', () => {
  it('merges duplicate File+Key selections but keeps same-named distinct Files independently addressable', () => {
    const first = entry('same.txt')
    const second = entry('same.txt')
    let sequence = 0
    const keyFor = createUploadIdempotencyKeyFactory()
    const next = reconcileUploadTasks([], [first, first, second], 'docs/', keyFor, () => ++sequence)
    expect(next.files).toEqual([first, second])
    expect(next.tasks).toHaveLength(2)
    expect(new Set(next.tasks.map((task) => task.id)).size).toBe(2)
    expect(new Set(next.tasks.map((task) => task.intentKey)).size).toBe(2)
    const again = reconcileUploadTasks(next.tasks, [first, second], 'docs/', keyFor, () => ++sequence)
    expect(again.tasks).toEqual(next.tasks)
  })

  it('retains old uncertain targets after editing the prefix and selects only the new queue for bulk send', () => {
    const file = entry(' file%20?.txt ')
    const keyFor = createUploadIdempotencyKeyFactory()
    let sequence = 0
    const before = reconcileUploadTasks([], [file], 'old/', keyFor, () => ++sequence)
    const uncertain = { ...before.tasks[0], state: 'unknown' as const }
    const after = reconcileUploadTasks([uncertain], [file], 'new/', keyFor, () => ++sequence)
    expect(after.tasks.map((task) => task.key)).toEqual(['new/ file%20?.txt ', 'old/ file%20?.txt '])
    expect(selectedUploadTasks(after.tasks, after.files, 'new/', keyFor).map((task) => task.key)).toEqual(['new/ file%20?.txt '])
    expect(after.tasks[1].intentKey).toBe(uncertain.intentKey)
  })

  it('releases confirmed File references, preserves display history, and does not requeue that successful intent', () => {
    const file = entry('one.txt')
    const keyFor = createUploadIdempotencyKeyFactory()
    const selected = reconcileUploadTasks([], [file], 'docs/', keyFor, () => 1)
    const finished = finishUploadTasks([{ ...selected.tasks[0], state: 'confirmed' }], selected.files, 'docs/', keyFor)
    expect(finished.files).toEqual([])
    expect(finished.tasks[0]).toMatchObject({ key: 'docs/one.txt', name: 'one.txt', state: 'confirmed', entry: undefined })
    const again = reconcileUploadTasks(finished.tasks, [file], 'docs/', keyFor, () => 2)
    expect(again.files).toEqual([])
    expect(again.tasks).toEqual(finished.tasks)
  })

  it('releases a removed uncertain File from both task storage and the selected queue', () => {
    const first = entry('one.txt')
    const second = entry('two.txt')
    const keyFor = createUploadIdempotencyKeyFactory()
    let sequence = 0
    const before = reconcileUploadTasks([], [first, second], 'docs/', keyFor, () => ++sequence)
    before.tasks[0] = { ...before.tasks[0], state: 'unknown' }
    const after = removeLocalUploadTask(before.tasks, before.files, 'docs/', keyFor, before.tasks[0].id)
    expect(after.files).toEqual([second])
    expect(after.tasks).toHaveLength(1)
    expect(after.tasks.some((task) => task.entry?.file === first.file)).toBe(false)
    expect(selectedUploadTasks(after.tasks, after.files, 'docs/', keyFor).map((task) => task.key)).toEqual(['docs/two.txt'])
  })

  it('removes an old-Key task without removing the same File selected at a new target', () => {
    const file = entry('one.txt')
    const keyFor = createUploadIdempotencyKeyFactory()
    let sequence = 0
    const before = reconcileUploadTasks([], [file], 'old/', keyFor, () => ++sequence)
    const uncertain = { ...before.tasks[0], state: 'unknown' as const }
    const changed = reconcileUploadTasks([uncertain], [file], 'new/', keyFor, () => ++sequence)
    const after = removeLocalUploadTask(changed.tasks, changed.files, 'new/', keyFor, uncertain.id)
    expect(after.files).toEqual([file])
    expect(after.tasks.map((task) => task.key)).toEqual(['new/one.txt'])
  })
})

describe('per-file queue outcomes', () => {
  it.each([408, 409, 425, 500, 503])('treats HTTP %s as an uncertain outcome, preserving unsent tasks', async (status) => {
    const first = entry('one.txt')
    const second = entry('two.txt')
    const taskState = vi.fn()
    const upload = vi.fn(async () => { throw new VaultApiError(status, 'Failure', 'request failed') })
    const result = await runUploadQueue({ client: { upload }, files: [first, second], prefix: '', signal: new AbortController().signal,
      keyFor: () => 'intent', isCurrent: () => true, progress: vi.fn(), taskState })
    expect(result).toMatchObject({ failed: true, completed: 0 })
    expect(upload).toHaveBeenCalledTimes(1)
    expect(taskState.mock.calls.map(([index, state]) => [index, state])).toEqual([[0, 'uploading'], [0, 'unknown']])
  })

  it.each([400, 403, 412, 413, 429])('labels explicit HTTP %s as request failure without claiming rollback', async (status) => {
    const taskState = vi.fn()
    await runUploadQueue({ client: { upload: async () => { throw new VaultApiError(status, 'Rejected', 'request rejected') } },
      files: [entry('one.txt')], prefix: '', signal: new AbortController().signal, keyFor: () => 'intent',
      isCurrent: () => true, progress: vi.fn(), taskState })
    expect(taskState.mock.calls.map((call) => call[1])).toEqual(['uploading', 'failed'])
  })

  it('uses the immutable task Key even when the editable prefix has changed', async () => {
    const file = entry('one.txt')
    const upload = vi.fn(async () => undefined)
    const keyFor = vi.fn(() => 'original-intent')
    const taskState = vi.fn()
    await runUploadQueue({ client: { upload }, files: [{ ...file, targetKey: 'old/one.txt' }], prefix: 'new/',
      signal: new AbortController().signal, keyFor, isCurrent: () => true, progress: vi.fn(), taskState })
    expect(upload).toHaveBeenCalledWith('old/one.txt', file.file, 'original-intent', expect.any(AbortSignal))
    expect(keyFor).toHaveBeenCalledExactlyOnceWith(file.file, 'old/one.txt')
    expect(taskState.mock.calls.map((call) => call[1])).toEqual(['uploading', 'confirmed'])
  })

  it('does not publish a late task outcome after its identity scope is invalidated', async () => {
    let current = true
    let resolve: () => void = () => undefined
    const pending = new Promise<void>((accept) => { resolve = accept })
    const taskState = vi.fn()
    const upload = vi.fn(() => pending)
    const running = runUploadQueue({ client: { upload }, files: [entry('one.txt'), entry('two.txt')], prefix: '',
      signal: new AbortController().signal, keyFor: () => 'intent', isCurrent: () => current, progress: vi.fn(), taskState })
    current = false
    resolve()
    await running
    expect(upload).toHaveBeenCalledTimes(1)
    expect(taskState.mock.calls.map((call) => call[1])).toEqual(['uploading'])
  })
})
