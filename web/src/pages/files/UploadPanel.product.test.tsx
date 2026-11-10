import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VaultClient } from '../../api/vault'
import { UploadPanel } from './UploadPanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
})

function render(upload: VaultClient['upload'], initialPrefix = ''): HTMLDivElement {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { container, root }
  act(() => root.render(<UploadPanel client={{ upload } as VaultClient} initialPrefix={initialPrefix} onUploaded={() => undefined} />))
  return container
}

async function selectFiles(container: HTMLElement, files: File[]): Promise<void> {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { files } })
  await act(async () => { container.querySelector('[data-iris-file-upload-zone]')!.dispatchEvent(event) })
}

async function startUpload(container: HTMLElement, count: number): Promise<void> {
  const button = [...container.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === `上传 ${count} 个文件`)
  if (!button) throw new Error('upload button missing')
  await act(async () => { button.click() })
}

function deferred() {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((accept) => { resolve = accept })
  return { promise, resolve }
}

function summary(container: HTMLElement): HTMLElement {
  const element = container.querySelector<HTMLElement>('[aria-label="上传概要"]')
  if (!element) throw new Error('upload summary missing')
  return element
}

describe('UploadPanel product feedback', () => {
  it('shows the root destination and total selected size before any request', async () => {
    const upload = vi.fn(async () => undefined)
    const container = render(upload)
    expect(summary(container).querySelector('code')?.textContent).toBe('根目录')
    expect(summary(container).textContent).toContain('0 个文件 · 0 B')

    await selectFiles(container, [new File(['a'.repeat(1024)], 'report.txt'), new File(['b'.repeat(512)], 'notes.txt')])
    expect(summary(container).textContent).toContain('待上传2 个文件 · 1.5 KiB')
    expect(upload).not.toHaveBeenCalled()
    expect(container.querySelector('progress')).toBeNull()
  })

  it('previews the actual upload prefix while keeping the entered prefix intact', async () => {
    const upload = vi.fn(async (_key: string, _file: File) => undefined)
    const prefix = '  项目+%/资料  '
    const container = render(upload, prefix)
    expect(container.querySelector<HTMLInputElement>('input[placeholder="team/project/"]')?.value).toBe(prefix)
    expect(summary(container).querySelector('code')?.textContent).toBe('项目+%/资料/')
    await selectFiles(container, [new File(['data'], 'a+#%.txt')])
    await startUpload(container, 1)
    expect(upload.mock.calls[0]?.[0]).toBe('项目+%/资料/a+#%.txt')
    expect(summary(container).textContent).toContain('待上传0 个文件 · 0 B')
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已上传 1 个文件。')
  })

  it('advances the file-count progress only after a server response confirms each upload', async () => {
    const first = deferred()
    const second = deferred()
    const upload = vi.fn(() => {
      if (upload.mock.calls.length === 1) return first.promise
      if (upload.mock.calls.length === 2) return second.promise
      return Promise.resolve()
    })
    const container = render(upload, 'docs/')
    await selectFiles(container, [new File(['one'], 'one.txt'), new File(['two'], 'two.txt'), new File([''], 'empty.txt')])
    await startUpload(container, 3)

    const progress = container.querySelector('progress')!
    expect(progress.getAttribute('aria-label')).toBe('已确认完成的文件数')
    expect(progress.max).toBe(3)
    expect(progress.value).toBe(0)
    expect(summary(container).textContent).toContain('本次上传3 个文件 · 6 B')
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已确认完成 0/3 个文件')

    await act(async () => { first.resolve(); await first.promise })
    expect(upload).toHaveBeenCalledTimes(2)
    expect(progress.value).toBe(1)
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已确认完成 1/3 个文件')

    await act(async () => { second.resolve(); await second.promise })
    expect(upload).toHaveBeenCalledTimes(3)
    expect(container.querySelector('progress')).toBeNull()
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已上传 3 个文件。')
  })

  it('reports the remaining count and size after a failure without sending later files', async () => {
    const upload = vi.fn(async () => {
      if (upload.mock.calls.length === 2) throw new Error('connection lost')
    })
    const container = render(upload)
    await selectFiles(container, [new File(['one'], 'one.txt'), new File(['four'], 'two.txt'), new File(['12345'], 'three.txt')])
    await startUpload(container, 3)
    expect(upload).toHaveBeenCalledTimes(2)
    expect(summary(container).textContent).toContain('待上传2 个文件 · 9 B')
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已完成 1/3：connection lost')
    expect(container.querySelector('progress')).toBeNull()
  })
})
