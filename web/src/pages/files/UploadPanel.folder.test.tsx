import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultClient } from '../../api/vault'
import { FOLDER_UPLOAD_LIMIT_MESSAGE } from './folderUploadSelection'
import { UploadPanel } from './UploadPanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined
const originalDirectory = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'webkitdirectory')

beforeEach(() => Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', {
  configurable: true, get(this: HTMLInputElement) { return this.hasAttribute('webkitdirectory') },
}))
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  if (originalDirectory) Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', originalDirectory)
  else Reflect.deleteProperty(HTMLInputElement.prototype, 'webkitdirectory')
  vi.restoreAllMocks()
})

function folderFile(name: string, relativePath: string, contents: string): File {
  const file = new File([contents], name, { type: 'text/plain' })
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath })
  return file
}
async function render(upload: VaultClient['upload'], prefix = 'base/'): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  mounted = { container, root: createRoot(container) }
  const client = { upload } as unknown as VaultClient
  await act(async () => mounted?.root.render(<UploadPanel client={client} initialPrefix={prefix} onUploaded={() => undefined} />))
  return container
}
function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((node) => node.textContent?.trim() === label)
  if (!found) throw new Error(`missing ${label}`)
  return found
}
async function click(container: HTMLElement, label: string): Promise<void> {
  await act(async () => button(container, label).click())
}
async function folder(container: HTMLElement, files: File[]): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[data-folder-upload-input]')!
  Object.defineProperty(input, 'files', { configurable: true, value: files })
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
}
async function drop(container: HTMLElement, files: File[]): Promise<void> {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { files } })
  await act(async () => { container.querySelector('[data-iris-file-upload-zone]')!.dispatchEvent(event) })
}
function row(container: HTMLElement, key: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('.upload-task')].find((item) => item.querySelector('code')?.textContent === key)
  if (!found) throw new Error(`missing task ${key}`)
  return found
}
async function blobText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
}

describe('folder files use the existing explicit upload queue', () => {
  it('mixes ordinary picks with exact nested folder paths without flattening, auto-sending or changing File bytes', async () => {
    const upload = vi.fn<VaultClient['upload']>(async () => undefined)
    const container = await render(upload)
    const ordinary = folderFile('loose.txt', 'ignored/ordinary/path.txt', 'loose original')
    const first = folderFile('same.txt ', ' 资料%2F+?# /子目录/same.txt ', 'first folder original')
    const second = folderFile('same.txt ', ' 资料%2F+?# /other/same.txt ', 'second folder original')
    await drop(container, [ordinary])
    await folder(container, [first, second])
    expect(upload).not.toHaveBeenCalled()
    expect(container.querySelectorAll('.upload-task-pending')).toHaveLength(3)
    expect(container.textContent).toContain('点击选择或将文件拖到这里（最多 20 个）')
    expect(container.querySelector('[aria-label="上传概要"]')?.textContent).toContain('待上传3 个文件')
    await click(container, '上传 3 个文件')
    expect(upload.mock.calls.map(([key]) => key)).toEqual([
      'base/loose.txt', 'base/ 资料%2F+?# /子目录/same.txt ', 'base/ 资料%2F+?# /other/same.txt ',
    ])
    expect(upload.mock.calls.map((call) => call[1])).toEqual([ordinary, first, second])
    expect(await blobText(upload.mock.calls[1][1])).toBe('first folder original')
    expect(await blobText(upload.mock.calls[2][1])).toBe('second folder original')
    expect(upload.mock.calls.every((call) => typeof call[2] === 'string' && call[3] instanceof AbortSignal)).toBe(true)
  })

  it('rejects a folder exceeding the shared combined limit atomically and accepts a smaller retry without losing existing picks', async () => {
    const upload = vi.fn<VaultClient['upload']>(async () => undefined)
    const container = await render(upload)
    await drop(container, Array.from({ length: 19 }, (_, index) => new File(['kept'], `kept-${index}.txt`)))
    const before = [...container.querySelectorAll('.upload-task')].map((item) => item.getAttribute('data-task-id'))
    await folder(container, [folderFile('a.txt', 'project/a.txt', 'a'), folderFile('b.txt', 'project/b.txt', 'b')])
    expect(container.textContent).toContain(FOLDER_UPLOAD_LIMIT_MESSAGE)
    expect([...container.querySelectorAll('.upload-task')].map((item) => item.getAttribute('data-task-id'))).toEqual(before)
    expect(upload).not.toHaveBeenCalled()
    const accepted = folderFile('only.txt', 'project/only.txt', 'accepted original')
    await folder(container, [accepted])
    expect(container.querySelectorAll('.upload-task-pending')).toHaveLength(20)
    expect(upload).not.toHaveBeenCalled()
    await click(container, '上传 20 个文件')
    expect(upload).toHaveBeenCalledTimes(20)
    expect(upload.mock.calls[19][0]).toBe('base/project/only.txt')
    expect(upload.mock.calls[19][1]).toBe(accepted)
  })

  it('sends subresource-named folder files as explicit object content after confirmation', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 201 }))
    const client = new VaultClient('/v1', () => '', fetcher)
    const container = await render(client.upload.bind(client))
    const files = ['tags', 'acl', 'metadata'].map((leaf) => folderFile(leaf, `资料%2F+?#/${leaf}`, `bytes for ${leaf}`))
    await folder(container, files)
    expect(fetcher).not.toHaveBeenCalled()
    expect(container.textContent).toContain('base/资料%2F+?#/tags')
    await click(container, '上传 3 个文件')
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ['/v1/file-content/base/%E8%B5%84%E6%96%99%252F%2B%3F%23/tags', 'PUT'],
      ['/v1/file-content/base/%E8%B5%84%E6%96%99%252F%2B%3F%23/acl', 'PUT'],
      ['/v1/file-content/base/%E8%B5%84%E6%96%99%252F%2B%3F%23/metadata', 'PUT'],
    ])
    expect(fetcher.mock.calls.map(([, init]) => init?.body)).toEqual(files)
  })

  it('retains a folder upload retry at its original nested Key and idempotency intent after prefix edits', async () => {
    const upload = vi.fn<VaultClient['upload']>().mockRejectedValueOnce(new TypeError('result unknown')).mockResolvedValue(undefined)
    const container = await render(upload)
    const file = folderFile('one.txt', 'project/nested/one.txt', 'unchanged nested original')
    await folder(container, [file])
    await click(container, '上传 1 个文件')
    expect(upload).toHaveBeenCalledTimes(1)
    const prefix = container.querySelector<HTMLInputElement>('input[placeholder="team/project/"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(prefix, 'new/')
      prefix.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click(row(container, 'base/project/nested/one.txt'), '核对后重试')
    expect(upload.mock.calls[1][0]).toBe('base/project/nested/one.txt')
    expect(upload.mock.calls[1][1]).toBe(file)
    expect(upload.mock.calls[1][2]).toBe(upload.mock.calls[0][2])
    expect(row(container, 'new/project/nested/one.txt').textContent).toContain('待发送')
    await click(container, '上传 1 个文件')
    expect(upload.mock.calls[2][0]).toBe('new/project/nested/one.txt')
    expect(upload.mock.calls[2][2]).not.toBe(upload.mock.calls[0][2])
  })
})
