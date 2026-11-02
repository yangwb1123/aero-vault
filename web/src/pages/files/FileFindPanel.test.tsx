import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { FilePage, VaultClient, VaultObject } from '../../api/vault'
import { FileFindPanel } from './FileFindPanel'
import type { FileLocation } from './fileLocation'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined
const initial: FileLocation = { path: 'browse/', view: 'mine', deleted: true, find: 'pre' }
const object = (key: string, content_type = 'text/plain'): VaultObject => ({
  bucket: 'default', key, content_type, size: 4, etag: 'etag', backend: 'local',
  created_at: '2026-10-06T10:00:00Z', updated_at: '2026-10-06T10:00:00Z',
})
const page = (objects: VaultObject[] = [], next_marker?: string): FilePage => ({
  objects, has_more: next_marker !== undefined, next_marker,
})
function clientWith(listFiles: VaultClient['listFiles']): VaultClient {
  return { listFiles } as VaultClient
}
function mount(client: VaultClient, location = initial) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { container, root }
  const change = vi.fn()
  const open = vi.fn()
  let current = { client, location }
  const render = (next: Partial<typeof current>) => {
    current = { ...current, ...next }
    act(() => root.render(<FileFindPanel {...current} change={change} open={open} />))
  }
  render({})
  return { container, render, change, open }
}
function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  expect(found, `missing ${label}`).toBeDefined()
  return found!
}
async function click(element: HTMLElement): Promise<void> {
  await act(async () => { element.click(); await Promise.resolve() })
}
async function edit(container: HTMLElement, query: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="字面 Key 前缀"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, query)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((accept) => { resolve = accept })
  return { promise, resolve }
}
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

  it('is explicitly literal, case-sensitive, cross-descendant, default-bucket and non-AI', () => {
    const listFiles = vi.fn(async () => page())
    const { container } = mount(clientWith(listFiles))
    expect(container.querySelector('h1')?.textContent).toBe('Key 前缀查找')
    for (const text of ['default', '跨子目录', '区分大小写', '字面 Key 前缀', '非子串或全文搜索', '不使用 AI', '不自动遍历']) {
      expect(container.textContent).toContain(text)
    }
    expect(container.textContent).toContain('尚未查找')
    expect(container.textContent).not.toContain('没有匹配文件')
    expect(listFiles).not.toHaveBeenCalled()
    expect(container.querySelector('[data-iris-file-upload-zone]')).toBeNull()
  })

  it('never labels empty or directory-only continuation pages as an exhausted no-match', async () => {
    const listFiles = vi.fn<VaultClient['listFiles']>()
      .mockResolvedValueOnce(page([object('pre/dir/', 'application/x-directory')], '%2F+?# '))
      .mockResolvedValueOnce(page([], '  ')).mockResolvedValueOnce(page())
    const { container } = mount(clientWith(listFiles))
    await click(button(container, '查找'))
    expect(container.textContent).toContain('已加载页面中暂无匹配文件')
    expect(container.textContent).toContain('仍有页面未加载')
    expect(container.textContent).not.toContain('已遍历完毕')
    await click(button(container, '加载下一页'))
    expect(container.textContent).toContain('已加载 2 页')
    expect(container.textContent).not.toContain('没有匹配文件')
    expect(listFiles).toHaveBeenCalledTimes(2)
    await click(button(container, '加载下一页'))
    expect(container.textContent).toContain('没有匹配文件（当前前缀已遍历完毕）')
    expect([...container.querySelectorAll('button')].some((item) => item.textContent === '加载下一页')).toBe(false)
    expect(listFiles.mock.calls).toEqual([
      ['pre', true, '', 'mine'], ['pre', true, '%2F+?# ', 'mine'], ['pre', true, '  ', 'mine'],
    ])
  })

  it('keeps a cursor fault partial and recovers with an explicit first-page restart', async () => {
    const listFiles = vi.fn<VaultClient['listFiles']>()
      .mockResolvedValueOnce({ objects: [object('pre/a')], has_more: true })
      .mockResolvedValueOnce(page([object('pre/fresh')]))
    const { container } = mount(clientWith(listFiles))
    await click(button(container, '查找'))
    expect(container.textContent).toContain('pre/a')
    expect(container.textContent).toContain('游标不可用或重复')
    expect(container.textContent).toContain('仍有页面未加载')
    expect(container.textContent).not.toContain('已遍历完毕')
    expect([...container.querySelectorAll('button')].some((item) => item.textContent === '加载下一页')).toBe(false)
    expect(listFiles).toHaveBeenCalledTimes(1)
    await click(button(container, '重试'))
    expect(listFiles.mock.calls.map((args) => args[2])).toEqual(['', ''])
    expect(container.textContent).toContain('pre/fresh')
    expect(container.textContent).not.toContain('pre/a')
    expect(container.textContent).not.toContain('游标不可用或重复')
  })

  it('retains rows through a failed continuation and retries only that page', async () => {
    const listFiles = vi.fn<VaultClient['listFiles']>().mockResolvedValueOnce(page([object('pre/a')], 'marker'))
      .mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce(page([object('pre/b')]))
    const { container } = mount(clientWith(listFiles))
    await click(button(container, '查找'))
    await click(button(container, '加载下一页'))
    expect(container.textContent).toContain('pre/a')
    expect(container.textContent).toContain('read failed')
    expect(container.textContent).toContain('仍有页面未加载')
    await click(button(container, '重试'))
    expect(listFiles.mock.calls.map((args) => args[2])).toEqual(['', 'marker', 'marker'])
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2)
    expect(container.textContent).toContain('已遍历完毕')
  })
  it('saves raw query and scope on submit and only opens after the controlled location is committed', async () => {
    const raw = ' Raw%2F+?#_ '
    const key = `${raw}/nested/a `
    const listFiles = vi.fn(async () => page([object(key)]))
    const { container, render, change, open } = mount(clientWith(listFiles))
    await edit(container, raw)
    expect(listFiles).not.toHaveBeenCalled()
    await click(button(container, '查找'))
    expect(change).toHaveBeenCalledExactlyOnceWith({ ...initial, find: raw })
    expect(listFiles).toHaveBeenCalledExactlyOnceWith(raw, true, '', 'mine')
    expect(button(container, '详情').disabled).toBe(true)
    await click(button(container, '详情'))
    expect(open).not.toHaveBeenCalled()
    render({ location: { ...initial, find: raw } })
    expect(button(container, '详情').disabled).toBe(false)
    await click(button(container, '详情'))
    expect(open).toHaveBeenCalledExactlyOnceWith(key, true)
    await edit(container, 'Other')
    expect(container.textContent).not.toContain(key)
    expect(container.textContent).toContain('尚未查找')
    expect(listFiles).toHaveBeenCalledTimes(1)
  })

  it('preserves the literal draft and browse directory when switching view, recycle or back to browse', async () => {
    const listFiles = vi.fn(async () => page())
    const { container, change } = mount(clientWith(listFiles))
    await edit(container, ' Raw ')
    await click(button(container, '可访问文件'))
    expect(change).toHaveBeenLastCalledWith({ ...initial, view: 'all', find: ' Raw ' })
    const toggle = container.querySelector<HTMLElement>('[role="switch"]')!
    await click(toggle)
    expect(change).toHaveBeenLastCalledWith({ ...initial, deleted: false, find: ' Raw ' })
    await click(button(container, '返回目录浏览'))
    expect(change).toHaveBeenLastCalledWith({ path: 'browse/', view: 'mine', deleted: true })
    expect(listFiles).not.toHaveBeenCalled()
  })

  it('ignores a late page after a query edit and resets input on external location changes', async () => {
    const pending = deferred<FilePage>()
    const listFiles = vi.fn(() => pending.promise)
    const { container, render } = mount(clientWith(listFiles))
    await click(button(container, '查找'))
    expect(button(container, '查找').disabled).toBe(true)
    await edit(container, 'Other')
    expect(button(container, '查找').disabled).toBe(false)
    await act(async () => { pending.resolve(page([object('pre/stale')])); await pending.promise })
    expect(container.textContent).not.toContain('pre/stale')
    render({ location: { ...initial, find: 'Route%2F ' } })
    expect(container.querySelector<HTMLInputElement>('input[aria-label="字面 Key 前缀"]')?.value).toBe('Route%2F ')
    expect(container.textContent).toContain('尚未查找')
    expect(listFiles).toHaveBeenCalledTimes(1)
  })

  it('clears rows and unsaved input on client changes without automatically reading with the new client', async () => {
    const first = vi.fn(async () => page([object('pre/a')]))
    const second = vi.fn(async () => page())
    const { container, render } = mount(clientWith(first))
    await click(button(container, '查找'))
    expect(container.textContent).toContain('pre/a')
    await edit(container, 'Unsaved')
    render({ client: clientWith(second) })
    expect(container.querySelector<HTMLInputElement>('input[aria-label="字面 Key 前缀"]')?.value).toBe('pre')
    expect(container.textContent).not.toContain('pre/a')
    expect(second).not.toHaveBeenCalled()
    await click(button(container, '查找'))
    expect(second).toHaveBeenCalledExactlyOnceWith('pre', true, '', 'mine')
  })

  it('makes an unsupported object-return location recoverable rather than losing the current scope', async () => {
    const listFiles = vi.fn(async () => page([object('pre/a')]))
    const { container, open } = mount(clientWith(listFiles))
    open.mockImplementationOnce(() => { throw new Error('对象返回位置超出支持范围') })
    await click(button(container, '查找'))
    await click(button(container, '详情'))
    expect(container.textContent).toContain('对象返回位置超出支持范围')
    expect(container.textContent).toContain('pre/a')
    expect(container.querySelector<HTMLInputElement>('input[aria-label="字面 Key 前缀"]')?.value).toBe('pre')
    expect(listFiles).toHaveBeenCalledTimes(1)
  })

  it('reports an oversized route instead of fetching a normalized or fabricated empty result', async () => {
    const listFiles = vi.fn(async () => page())
    const { container } = mount(clientWith(listFiles), { ...initial, find: 'a'.repeat(4097) })
    await click(button(container, '查找'))
    expect(container.textContent).toContain('超出支持范围')
    expect(container.textContent).not.toContain('没有匹配文件')
    expect(listFiles).not.toHaveBeenCalled()
  })
