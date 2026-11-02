import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { VaultClient, type VaultObject } from '../api/vault'
import { FilesPage } from './FilesPage'
import type { FileLocation } from './files/fileLocation'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined
const object = (key: string, content_type = 'text/plain'): VaultObject => ({
  bucket: 'default', key, content_type, size: 4, etag: 'etag', backend: 'local',
  created_at: '2026-10-06T10:00:00Z', updated_at: '2026-10-06T10:00:00Z',
})
function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}
function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  expect(found, `missing button ${label}`).toBeDefined()
  return found!
}
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}
async function click(element: HTMLElement): Promise<void> {
  await act(async () => { element.click(); await Promise.resolve() })
  await settle()
}
async function typePrefix(container: HTMLElement, prefix: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="字面 Key 前缀"]')!
  expect(input).not.toBeNull()
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, prefix)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function render(client: VaultClient, open = vi.fn(), location?: FileLocation, change = vi.fn()): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<FilesPage client={client} onOpenObject={open}
    location={location} onLocationChange={change} />))
  return mounted.container
}
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

  it('discovers a descendant beyond the first 200 objects with one page per explicit action and no AI', async () => {
    const prefix = 'Needle'
    const marker = ' opaque%2F+?# 游标 '
    const target = `${prefix}/deep/report.txt`
    const fetcher = vi.fn(async (request: RequestInfo | URL) => {
      const url = new URL(String(request), 'http://localhost')
      if (url.pathname === '/v1/folders') return json({ prefix: '', items: [] })
      expect(url.pathname).toBe('/v1/files')
      if (!url.searchParams.has('prefix')) return json({ objects: [], has_more: false })
      expect(url.searchParams.get('prefix')).toBe(prefix)
      if (!url.searchParams.has('marker')) return json({
        objects: Array.from({ length: 200 }, (_, i) => object(`${prefix}/${i}/`, 'application/x-directory')),
        has_more: true, next_marker: marker,
      })
      expect(url.searchParams.get('marker')).toBe(marker)
      return json({ objects: [object(target)], has_more: false })
    })
    const open = vi.fn()
    const container = render(new VaultClient('/v1', () => '', fetcher as typeof fetch), open)
    await settle()
    await click(button(container, 'Key 前缀查找'))
    const before = fetcher.mock.calls.length
    await typePrefix(container, prefix)
    expect(fetcher).toHaveBeenCalledTimes(before)
    await click(button(container, '查找'))
    expect(fetcher).toHaveBeenCalledTimes(before + 1)
    expect(container.textContent).toContain('仍有页面未加载')
    expect(container.textContent).not.toContain('没有匹配文件')
    expect(container.querySelector('tbody')?.textContent).not.toContain(target)
    await settle()
    expect(fetcher).toHaveBeenCalledTimes(before + 1)
    await click(button(container, '加载下一页'))
    expect(fetcher).toHaveBeenCalledTimes(before + 2)
    expect(container.querySelector('tbody')?.textContent).toContain(target)
    expect(container.textContent).toContain('已遍历完毕')
    await click(button(container, '详情'))
    expect(open).toHaveBeenCalledExactlyOnceWith(target, false)
    expect(fetcher.mock.calls.every(([request]) => !String(request).includes('/search'))).toBe(true)
    expect(container.querySelector('[data-iris-file-upload-zone]')).toBeNull()
    expect(container.querySelector('table input[type="checkbox"]')).toBeNull()
  })

  it('uses the literal find prefix, view and recycle state instead of the retained browse directory', async () => {
    const prefix = ' 资料%2F+?#_ '
    const key = `${prefix}nested/a.txt`
    const fetcher = vi.fn(async (_request: RequestInfo | URL) => json({ objects: [object(key)], has_more: false }))
    const client = new VaultClient('/v1', () => '', fetcher as typeof fetch)
    const location = { path: 'browse/', view: 'mine' as const, deleted: true, find: prefix }
    const open = vi.fn()
    const change = vi.fn()
    const container = render(client, open, location, change)
    await settle()
    expect(fetcher).not.toHaveBeenCalled()
    await click(button(container, '查找'))
    expect(fetcher).toHaveBeenCalledTimes(1)
    const url = new URL(String(fetcher.mock.calls[0]?.[0]), 'http://localhost')
    expect(Object.fromEntries(url.searchParams)).toEqual({ limit: '200', view: 'mine', prefix, deleted: 'true' })
    await click(button(container, '详情'))
    expect(open).toHaveBeenCalledExactlyOnceWith(key, true)
    await click(button(container, '返回目录浏览'))
    expect(change).toHaveBeenLastCalledWith({ path: 'browse/', view: 'mine', deleted: true })
    expect(container.textContent).toContain('区分大小写')
    expect(container.textContent).toContain('非子串或全文搜索')
  })

  it('fences browse continuations when switching modes and hides find rows on a query edit', async () => {
    let resolve: (response: Response) => void = () => undefined
    const pending = new Promise<Response>((accept) => { resolve = accept })
    const fetcher = vi.fn(async (request: RequestInfo | URL) => {
      const url = new URL(String(request), 'http://localhost')
      if (url.pathname === '/v1/folders') return json({ prefix: '', items: [] })
      if (url.searchParams.has('marker')) return pending
      return json({ objects: [object('Needle/a')], has_more: true, next_marker: 'Needle/a' })
    })
    const container = render(new VaultClient('/v1', () => '', fetcher as typeof fetch))
    await settle()
    await click(button(container, '加载更多'))
    await click(button(container, 'Key 前缀查找'))
    await typePrefix(container, 'Needle')
    await click(button(container, '查找'))
    expect(container.textContent).toContain('Needle/a')
    await typePrefix(container, 'Other')
    expect(container.textContent).not.toContain('Needle/a')
    const calls = fetcher.mock.calls.length
    await act(async () => { resolve(json({ objects: [object('stale/a')], has_more: false })); await pending })
    expect(container.textContent).not.toContain('stale/a')
    expect(fetcher).toHaveBeenCalledTimes(calls)
    await click(button(container, '返回目录浏览'))
    await settle()
    expect(container.textContent).not.toContain('stale/a')
  })
