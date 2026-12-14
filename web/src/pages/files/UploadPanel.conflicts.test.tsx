import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { IrisFileUploadFile } from '@iris-ui-kit/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultApiError, type VaultClient } from '../../api/vault'
import { UploadPanel } from './UploadPanel'
import { useFileUpload } from './useFileUpload'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
type UploadHook = ReturnType<typeof useFileUpload>
let mounted: { container: HTMLDivElement; root: Root } | undefined
let latest: UploadHook | undefined
const clientWith = (upload: VaultClient['upload']) => ({ upload }) as unknown as VaultClient
const entry = (file: File): IrisFileUploadFile => ({ file, name: file.name, size: file.size, type: file.type })

function Harness({ client, prefix, refresh }: { client: VaultClient; prefix: string; refresh(): void }) {
  latest = useFileUpload(client, prefix, refresh)
  return null
}

function current(): UploadHook {
  if (!latest) throw new Error('upload hook has not mounted')
  return latest
}

function container(): HTMLDivElement {
  if (!mounted) {
    const element = document.createElement('div')
    document.body.append(element)
    mounted = { container: element, root: createRoot(element) }
  }
  return mounted.container
}

async function mount(client: VaultClient, prefix = 'docs/', refresh = vi.fn()) {
  container()
  await act(async () => mounted?.root.render(<Harness client={client} prefix={prefix} refresh={refresh} />))
  return refresh
}

async function select(files: File[], prefix?: string): Promise<void> {
  await act(async () => current().change({ files: files.map(entry), ...(prefix !== undefined ? { prefix } : {}) }))
}

async function text(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsText(file)
  })
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((accept) => { resolve = accept })
  return { promise, resolve }
}

function button(target: HTMLElement, label: string): HTMLButtonElement {
  const found = [...target.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!found) throw new Error(`missing button ${label}`)
  return found
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  latest = undefined
  vi.restoreAllMocks()
})

describe('local upload exact target conflict preflight', () => {
  it('keeps repeated selections of the same File and Key as one intent and uploads once', async () => {
    const upload = vi.fn<VaultClient['upload']>(async () => undefined)
    await mount(clientWith(upload))
    const file = new File(['one payload'], 'same.txt')
    await select([file, file])
    expect(current().files).toHaveLength(1)
    expect(current().tasks).toHaveLength(1)
    expect(current().conflicts).toEqual([])
    expect(current().blockedTaskIDs.size).toBe(0)
    expect(current().bulkBlocked).toBe(false)
    await act(async () => current().upload())
    expect(upload).toHaveBeenCalledExactlyOnceWith('docs/same.txt', file, expect.any(String), expect.any(AbortSignal))
    expect(current().tasks[0].state).toBe('confirmed')
  })

  it('blocks direct bulk and single handlers before any request, then sends the remaining original file after removal', async () => {
    const upload = vi.fn<VaultClient['upload']>(async () => undefined)
    const refresh = await mount(clientWith(upload))
    const first = new File(['first contents'], 'same.txt')
    const second = new File(['second original contents'], 'same.txt')
    const other = new File(['unrelated'], 'other.txt')
    await select([first, second, other])
    const before = current().tasks.map((task) => ({ id: task.id, intentKey: task.intentKey, state: task.state }))
    const [firstID, secondID] = current().tasks.map((task) => task.id)
    expect(current().conflicts.map((conflict) => conflict.key)).toEqual(['docs/same.txt'])
    expect([...current().blockedTaskIDs]).toEqual([firstID, secondID])
    expect(current().bulkBlocked).toBe(true)
    await act(async () => { await current().upload(); await current().retryTask(firstID); await current().retryTask(secondID) })
    expect(upload).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
    expect(current().busy).toBe(false)
    expect(current().tasks.map((task) => ({ id: task.id, intentKey: task.intentKey, state: task.state }))).toEqual(before)
    await act(async () => current().removeTask(firstID))
    expect(current().conflicts).toEqual([])
    expect(current().bulkBlocked).toBe(false)
    expect(current().files.map((item) => item.file)).toEqual([second, other])
    expect(current().tasks.some((task) => task.entry?.file === first)).toBe(false)
    await act(async () => current().upload())
    expect(upload.mock.calls.map((call) => call[0])).toEqual(['docs/same.txt', 'docs/other.txt'])
    expect(upload.mock.calls[0][1]).toBe(second)
    expect(await text(upload.mock.calls[0][1])).toBe('second original contents')
    expect(current().tasks.every((task) => task.state === 'confirmed')).toBe(true)
  })

  it('allows a unique single task while other Keys conflict, without sending or dropping conflicting tasks', async () => {
    const upload = vi.fn<VaultClient['upload']>(async () => undefined)
    await mount(clientWith(upload))
    const unique = new File(['unique contents'], 'unique.txt')
    await select([new File(['a'], 'same.txt'), new File(['b'], 'same.txt'), unique])
    const uniqueID = current().tasks.find((task) => task.name === unique.name)!.id
    await act(async () => current().retryTask(uniqueID))
    expect(upload).toHaveBeenCalledExactlyOnceWith('docs/unique.txt', unique, expect.any(String), expect.any(AbortSignal))
    expect(current().tasks.filter((task) => task.state === 'pending')).toHaveLength(2)
    expect(current().conflicts).toHaveLength(1)
    expect(current().bulkBlocked).toBe(true)
    await act(async () => current().upload())
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it.each([
    new TypeError('unconfirmed write'), new VaultApiError(403, 'Denied', 'request rejected'),
  ])('checks retained old-target tasks against a newly selected File and preserves explicit old-Key retries', async (error) => {
    const upload = vi.fn<VaultClient['upload']>().mockRejectedValueOnce(error).mockResolvedValue(undefined)
    await mount(clientWith(upload))
    const previous = new File(['old original'], 'same.txt')
    await select([previous])
    await act(async () => current().upload())
    const old = current().tasks[0]
    const oldIntent = upload.mock.calls[0][2]
    await select([new File(['new original'], 'same.txt')], 'other/')
    expect(current().conflicts).toHaveLength(0)
    await act(async () => current().change({ prefix: 'docs/' }))
    expect(current().tasks.map((task) => task.key)).toEqual(['docs/same.txt', 'docs/same.txt'])
    expect(current().conflicts).toHaveLength(1)
    expect(current().bulkBlocked).toBe(true)
    await act(async () => { await current().upload(); await current().retryTask(old.id) })
    expect(upload).toHaveBeenCalledTimes(1)
    await act(async () => current().change({ prefix: 'separate/' }))
    expect(current().conflicts).toHaveLength(0)
    expect(current().bulkBlocked).toBe(false)
    await act(async () => current().retryTask(old.id))
    expect(upload.mock.calls[1]).toEqual(['docs/same.txt', previous, oldIntent, expect.any(AbortSignal)])
    expect(current().tasks.find((task) => task.key === 'separate/same.txt')?.state).toBe('pending')
    await act(async () => current().upload())
    expect(upload.mock.calls.map((call) => call[0])).toEqual(['docs/same.txt', 'docs/same.txt', 'separate/same.txt'])
  })

  it('does not mistake confirmed history for a conflict with a new File targeting the same Key', async () => {
    const upload = vi.fn<VaultClient['upload']>(async () => undefined)
    await mount(clientWith(upload))
    await select([new File(['confirmed'], 'same.txt')])
    await act(async () => current().upload())
    const confirmed = current().tasks[0]
    await select([new File(['deliberate new upload'], 'same.txt')])
    expect(confirmed.state).toBe('confirmed')
    expect(current().tasks.find((task) => task.id === confirmed.id)?.entry).toBeUndefined()
    expect(current().conflicts).toEqual([])
    expect(current().bulkBlocked).toBe(false)
    await act(async () => current().upload())
    expect(upload).toHaveBeenCalledTimes(2)
    expect(upload.mock.calls[1][2]).not.toBe(upload.mock.calls[0][2])
  })

  it.each(['client', 'directory'])('resets conflict ownership on %s replacement and ignores an old request completion', async (replacement) => {
    const pending = deferred()
    const upload = vi.fn<VaultClient['upload']>(() => pending.promise)
    const previous = clientWith(upload)
    const refresh = vi.fn()
    await mount(previous, 'docs/', refresh)
    await select([new File(['a'], 'same.txt'), new File(['b'], 'same.txt'), new File(['unique'], 'unique.txt')])
    const single = current().tasks.find((task) => task.name === 'unique.txt')!
    act(() => { void current().retryTask(single.id) })
    const signal = upload.mock.calls[0][3]
    expect(current().busy).toBe(true)
    const nextUpload = vi.fn(async () => undefined)
    await mount(replacement === 'client' ? clientWith(nextUpload) : previous, replacement === 'directory' ? 'next/' : 'docs/', refresh)
    expect(signal?.aborted).toBe(true)
    expect(current().tasks).toEqual([])
    expect(current().conflicts).toEqual([])
    expect(current().blockedTaskIDs.size).toBe(0)
    expect(current().bulkBlocked).toBe(false)
    await act(async () => { pending.resolve(); await pending.promise })
    expect(current().tasks).toEqual([])
    expect(current().message).toBeUndefined()
    expect(refresh).not.toHaveBeenCalled()
    expect(nextUpload).not.toHaveBeenCalled()
  })

  it('also disables conflicting UI sends while retaining per-task removal', async () => {
    const upload = vi.fn<VaultClient['upload']>(async () => undefined)
    const target = container()
    await act(async () => mounted?.root.render(<UploadPanel client={clientWith(upload)} initialPrefix="docs/" onUploaded={() => undefined} />))
    const first = new File(['first'], 'same.txt')
    const second = new File(['second original'], 'same.txt')
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: { files: [first, second] } })
    await act(async () => target.querySelector('[data-iris-file-upload-zone]')!.dispatchEvent(event))
    expect(button(target, '上传 2 个文件').disabled).toBe(true)
    const rows = [...target.querySelectorAll<HTMLElement>('.upload-task')]
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(button(row, '发送此文件').disabled).toBe(true)
      expect(button(row, '移除本地任务').disabled).toBe(false)
    }
    await act(async () => button(rows[0], '移除本地任务').click())
    expect(button(target, '上传 1 个文件').disabled).toBe(false)
    expect(upload).not.toHaveBeenCalled()
    await act(async () => button(target, '上传 1 个文件').click())
    expect(upload).toHaveBeenCalledExactlyOnceWith('docs/same.txt', second, expect.any(String), expect.any(AbortSignal))
  })
})
