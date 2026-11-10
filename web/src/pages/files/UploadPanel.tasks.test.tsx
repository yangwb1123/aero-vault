import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultApiError, VaultClient } from '../../api/vault'
import { UploadPanel } from './UploadPanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined
const entries = () => [new File(['one'], 'one.txt'), new File(['two'], 'two.txt'), new File(['three'], 'three.txt')]
const clientWith = (upload: VaultClient['upload']) => ({ upload }) as unknown as VaultClient

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

async function render(client: VaultClient, prefix = 'docs/') {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  await act(async () => mounted?.root.render(<UploadPanel client={client} initialPrefix={prefix} onUploaded={() => undefined} />))
  return mounted.container
}

async function drop(container: HTMLElement, files: File[]) {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { files } })
  await act(async () => container.querySelector('[data-iris-file-upload-zone]')!.dispatchEvent(event))
}

async function click(container: HTMLElement, label: string) {
  const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === label)
  if (!button) throw new Error(`missing ${label}`)
  await act(async () => button.click())
}

function row(container: HTMLElement, key: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('.upload-task')].find((item) => item.querySelector('code')?.textContent === key)
  if (!found) throw new Error(`missing task ${key}`)
  return found
}

async function editPrefix(container: HTMLElement, value: string) {
  const input = container.querySelector<HTMLInputElement>('input[placeholder="team/project/"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('individual upload task workflow', () => {
  it('retains each outcome, retries only the chosen failure, and never resends a confirmed file', async () => {
    const upload = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new VaultApiError(403, 'Denied', 'not allowed')).mockResolvedValue(undefined)
    const container = await render(clientWith(upload))
    await drop(container, entries())
    expect(container.querySelectorAll('.upload-task-pending')).toHaveLength(3)
    await click(container, '上传 3 个文件')
    expect(upload).toHaveBeenCalledTimes(2)
    expect(row(container, 'docs/two.txt').textContent).toContain('请求失败')
    expect(row(container, 'docs/three.txt').textContent).toContain('待发送')
    await click(row(container, 'docs/two.txt'), '重试此文件')
    expect(upload).toHaveBeenCalledTimes(3)
    expect(upload.mock.calls[2][0]).toBe('docs/two.txt')
    expect(upload.mock.calls[2][2]).toBe(upload.mock.calls[1][2])
    expect(row(container, 'docs/three.txt').textContent).toContain('待发送')
    await click(row(container, 'docs/three.txt'), '发送此文件')
    expect(upload.mock.calls.map((call) => call[0])).toEqual(['docs/one.txt', 'docs/two.txt', 'docs/two.txt', 'docs/three.txt'])
    expect(container.textContent).toContain('已确认成功 3 个文件')
    await click(container, '查看已确认记录')
    expect(container.querySelectorAll('.upload-task-confirmed')).toHaveLength(3)
    expect(container.querySelector('.upload-task-confirmed button')).toBeNull()
  })

  it('keeps unknown results explicit and sends no retry or subsequent task automatically', async () => {
    const upload = vi.fn().mockRejectedValueOnce(new TypeError('connection lost')).mockResolvedValue(undefined)
    const container = await render(clientWith(upload))
    await drop(container, entries().slice(0, 2))
    await click(container, '上传 2 个文件')
    expect(upload).toHaveBeenCalledTimes(1)
    expect(row(container, 'docs/one.txt').textContent).toContain('结果未确认')
    expect(row(container, 'docs/one.txt').textContent).toContain('请核对文件列表')
    expect(row(container, 'docs/one.txt').textContent).toContain('取消不等于回滚')
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(upload).toHaveBeenCalledTimes(1)
    await click(row(container, 'docs/one.txt'), '核对后重试')
    expect(upload).toHaveBeenCalledTimes(2)
    expect(upload.mock.calls[1][2]).toBe(upload.mock.calls[0][2])
    expect(row(container, 'docs/two.txt').textContent).toContain('待发送')
  })

  it('pins an old uncertain retry to its original Key after the target prefix is edited', async () => {
    const upload = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(undefined)
    const container = await render(clientWith(upload))
    await drop(container, entries().slice(0, 1))
    await click(container, '上传 1 个文件')
    await editPrefix(container, 'new/')
    expect(row(container, 'new/one.txt').textContent).toContain('待发送')
    expect(row(container, 'docs/one.txt').textContent).toContain('结果未确认')
    await click(row(container, 'docs/one.txt'), '核对后重试')
    expect(upload.mock.calls[1][0]).toBe('docs/one.txt')
    expect(upload.mock.calls[1][2]).toBe(upload.mock.calls[0][2])
    expect(row(container, 'new/one.txt').textContent).toContain('待发送')
    await click(row(container, 'new/one.txt'), '发送此文件')
    expect(upload.mock.calls[2][0]).toBe('new/one.txt')
    expect(upload.mock.calls[2][2]).not.toBe(upload.mock.calls[0][2])
  })

  it('shows the cancelled active file as unconfirmed and waits for a chosen retry', async () => {
    const upload = vi.fn((_key: string, _file: File, _id?: string, signal?: AbortSignal) => {
      if (upload.mock.calls.length > 1) return Promise.resolve()
      return new Promise<void>((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError'))))
    })
    const container = await render(clientWith(upload))
    await drop(container, entries().slice(0, 2))
    await click(container, '上传 2 个文件')
    await click(container, '取消上传')
    expect(row(container, 'docs/one.txt').textContent).toContain('结果未确认')
    expect(row(container, 'docs/two.txt').textContent).toContain('待发送')
    expect(upload).toHaveBeenCalledTimes(1)
    await click(row(container, 'docs/one.txt'), '核对后重试')
    expect(upload).toHaveBeenCalledTimes(2)
    expect(upload.mock.calls[1][2]).toBe(upload.mock.calls[0][2])
    expect(row(container, 'docs/two.txt').textContent).toContain('待发送')
  })

  it('preserves successful history only within the current identity and directory', async () => {
    const client = clientWith(vi.fn(async () => undefined))
    const container = await render(client)
    await drop(container, entries().slice(0, 1))
    await click(container, '上传 1 个文件')
    await click(container, '查看已确认记录')
    expect(container.textContent).toContain('docs/one.txt')
    await render(client, 'other/')
    expect(container.querySelector('[aria-label="逐文件上传任务"]')).toBeNull()
    expect(container.textContent).not.toContain('docs/one.txt')
    await drop(container, entries().slice(1, 2))
    await click(container, '上传 1 个文件')
    await render(clientWith(vi.fn(async () => undefined)), 'other/')
    expect(container.textContent).not.toContain('two.txt')
    expect(container.querySelector('[aria-label="逐文件上传任务"]')).toBeNull()
  })

  it('keeps actual in-flight status visible and blocks duplicate per-file sends until completion', async () => {
    let resolve: () => void = () => undefined
    const pending = new Promise<void>((accept) => { resolve = accept })
    const upload = vi.fn(() => pending)
    const container = await render(clientWith(upload))
    await drop(container, entries().slice(0, 2))
    await click(row(container, 'docs/one.txt'), '发送此文件')
    expect(row(container, 'docs/one.txt').textContent).toContain('上传中')
    expect(row(container, 'docs/two.txt').querySelector('button')?.disabled).toBe(true)
    expect([...row(container, 'docs/two.txt').querySelectorAll('button')].every((button) => button.disabled)).toBe(true)
    await click(row(container, 'docs/two.txt'), '发送此文件')
    expect(upload).toHaveBeenCalledTimes(1)
    await act(async () => { resolve(); await pending })
    expect(upload).toHaveBeenCalledTimes(1)
    expect(row(container, 'docs/two.txt').textContent).toContain('待发送')
  })

  it('shows the one-file attempt snapshot when one of three selected files is sent', async () => {
    let resolve: () => void = () => undefined
    const pending = new Promise<void>((accept) => { resolve = accept })
    const upload = vi.fn((_key: string, _file: File) => pending)
    const container = await render(clientWith(upload))
    await drop(container, entries())
    await click(row(container, 'docs/three.txt'), '发送此文件')
    const summary = container.querySelector('[aria-label="上传概要"]')!
    expect(summary.querySelector('code')?.textContent).toBe('docs/three.txt')
    expect(summary.textContent).toContain('本次上传1 个文件 · 5 B')
    expect(container.querySelector('progress')?.max).toBe(1)
    expect(upload.mock.calls[0][0]).toBe('docs/three.txt')
    await act(async () => { resolve(); await pending })
    expect(summary.querySelector('code')?.textContent).toBe('docs/')
    expect(summary.textContent).toContain('待上传2 个文件 · 6 B')
  })

  it('shows the fixed old target during retry instead of the newly edited queue target', async () => {
    let resolve: () => void = () => undefined
    const pending = new Promise<void>((accept) => { resolve = accept })
    const upload = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockImplementationOnce(() => pending)
    const container = await render(clientWith(upload))
    await drop(container, entries().slice(0, 1))
    await click(container, '上传 1 个文件')
    await editPrefix(container, 'new/')
    const summary = container.querySelector('[aria-label="上传概要"]')!
    expect(summary.querySelector('code')?.textContent).toBe('new/')
    await click(row(container, 'docs/one.txt'), '核对后重试')
    expect(summary.querySelector('code')?.textContent).toBe('docs/one.txt')
    expect(summary.textContent).toContain('本次上传1 个文件 · 3 B')
    expect(upload.mock.calls[1][0]).toBe('docs/one.txt')
    await act(async () => { resolve(); await pending })
    expect(summary.querySelector('code')?.textContent).toBe('new/')
    expect(summary.textContent).toContain('待上传1 个文件 · 3 B')
  })

  it.each([
    new TypeError('network outcome unknown'), new VaultApiError(403, 'Denied', 'request rejected'),
  ])('removes a local failed or uncertain task without requesting or retrying it', async (error) => {
    const upload = vi.fn(async () => { throw error })
    const container = await render(clientWith(upload))
    await drop(container, entries().slice(0, 2))
    await click(container, '上传 2 个文件')
    expect(upload).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('移除本地任务仅清除本页记录，不撤销服务端写入')
    await click(row(container, 'docs/one.txt'), '移除本地任务')
    expect(container.querySelectorAll('.upload-task')).toHaveLength(1)
    expect(container.querySelector('.upload-task code')?.textContent).toBe('docs/two.txt')
    expect(container.textContent).not.toContain('one.txt')
    expect(upload).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[aria-label="上传概要"]')?.textContent).toContain('待上传1 个文件 · 3 B')
  })
})
