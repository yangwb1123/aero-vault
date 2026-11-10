import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VaultClient, VaultObject } from '../api/vault'
import { FilesPage } from './FilesPage'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined

const object = (key: string): VaultObject => ({ key, bucket: 'default', size: 5,
  etag: key, backend: 'local', created_at: '2026-11-05T00:00:00Z', updated_at: '2026-11-05T00:00:00Z' })

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

function render(client: VaultClient, path = '') {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { container, root }
  act(() => root.render(<FilesPage client={client} location={{ path, deleted: false, view: 'all' }} onOpenObject={vi.fn()} />))
  return container
}

function button(container: HTMLElement, label: string) {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!found) throw new Error(`missing button: ${label}`)
  return found
}

async function click(element: HTMLButtonElement) {
  await act(async () => { element.click() })
  await settle()
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
})

describe('file workbench context and refresh', () => {
  it('keeps the literal location visible without normalizing or writing it', async () => {
    const path = ' 资料%2F+?# /'
    const listFiles = vi.fn(async () => ({ objects: [], has_more: false }))
    const client = { listFiles, listFolder: vi.fn(async () => ({ prefix: path, items: [] })) } as unknown as VaultClient
    const container = render(client, path)
    await settle()
    expect(container.querySelector('[aria-label="当前浏览范围"] strong')?.textContent).toBe(path)
    expect(container.querySelector<HTMLInputElement>('[aria-label="目录路径"]')?.value).toBe(path)
    expect(listFiles).toHaveBeenCalledWith(path, false)
    expect(container.textContent).toContain('当前目录不支持上传')
  })

  it('refreshes the first page and discards old continuations without issuing a mutation', async () => {
    const listFiles = vi.fn(async (_path?: string, _deleted?: boolean, marker?: string) => ({
      objects: [object(marker ? 'second.txt' : listFiles.mock.calls.length > 2 ? 'fresh.txt' : 'first.txt')],
      has_more: !marker, next_marker: marker ? undefined : 'first.txt',
    }))
    const client = { listFiles, listFolder: vi.fn(async () => ({ prefix: '', items: [] })) } as unknown as VaultClient
    const container = render(client)
    await settle()
    await click(button(container, '加载更多'))
    expect(container.querySelector('tbody')?.textContent).toContain('second.txt')
    await click(button(container, '刷新文件'))
    expect(listFiles).toHaveBeenCalledTimes(3)
    expect(listFiles.mock.calls[2]).toEqual(['', false])
    expect(container.querySelector('tbody')?.textContent).toContain('fresh.txt')
    expect(container.querySelector('tbody')?.textContent).not.toContain('second.txt')
  })

  it('disables manual refresh until the pending read is settled', async () => {
    let finish: (value: { objects: VaultObject[]; has_more: boolean }) => void = () => {}
    const pending = new Promise<{ objects: VaultObject[]; has_more: boolean }>((resolve) => { finish = resolve })
    const listFiles = vi.fn(() => pending)
    const client = { listFiles, listFolder: vi.fn(async () => ({ prefix: '', items: [] })) } as unknown as VaultClient
    const container = render(client)
    expect(button(container, '刷新文件').disabled).toBe(true)
    await click(button(container, '刷新文件'))
    expect(listFiles).toHaveBeenCalledTimes(1)
    await act(async () => { finish({ objects: [], has_more: false }); await pending })
    expect(button(container, '刷新文件').disabled).toBe(false)
  })
})
