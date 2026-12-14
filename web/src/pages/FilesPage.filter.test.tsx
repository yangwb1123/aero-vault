import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultClient, type VaultObject } from '../api/vault'
import type { FileLocation } from './files/fileLocation'
import { FilesPage } from './FilesPage'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const location: FileLocation = { path: '', view: 'all', deleted: false }
const marker = ' opaque%2F+?# 游标 '
const literalKey = ' z%2F+.TXT '
const pdfKey = 'a%2f+.pdf'
const plainKey = 'plain.txt'
const tailKey = 'm%2F+tail.txt'
let mounted: { container: HTMLDivElement; root: Root } | undefined

function object(key: string, content_type: string): VaultObject {
  return { bucket: 'default', key, content_type, size: 4, etag: 'etag', backend: 'local',
    created_at: '2026-11-26T10:00:00Z', updated_at: '2026-11-26T10:00:00Z' }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}

function fixture({ missingMarker = false }: { missingMarker?: boolean } = {}) {
  const objects = [object(literalKey, 'text/plain'), object(pdfKey, 'application/pdf'), object(plainKey, 'text/plain')]
  const batch = vi.fn(async () => json({ results: objects.map(({ key }) => ({ key, deleted: false, error: 'denied' })) }))
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname === '/v1/batch/delete') return batch()
    if (url.pathname !== '/v1/files') return json({ prefix: '', items: [] })
    if (url.searchParams.has('marker')) return json({ objects: [object(tailKey, 'text/plain')], has_more: false })
    const prefix = url.searchParams.get('prefix') ?? ''
    return json({ objects: objects.map((item) => ({ ...item, key: prefix + item.key })), has_more: true,
      ...(missingMarker ? {} : { next_marker: marker }) })
  })
  return { client: new VaultClient('/v1', () => 'token', fetcher as typeof fetch), fetcher, batch }
}

function render(client: VaultClient, target = location): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<FilesPage client={client} location={target} onOpenObject={() => undefined} />))
  return mounted.container
}

function control<T extends HTMLElement>(container: HTMLElement, label: string): T {
  const element = container.querySelector<T>(`[aria-label="${label}"]`)
  if (!element) throw new Error(`missing control ${label}`)
  return element
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const element = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!element) throw new Error(`missing button ${label}`)
  return element
}

function query(container: HTMLElement): HTMLInputElement {
  return control(container, '筛选已加载文件')
}

function rowKeys(container: HTMLElement): Array<string | null> {
  return [...container.querySelectorAll('tbody tr strong')].map((node) => node.textContent)
}

function selectedKeys(container: HTMLElement): Array<string | null> {
  return [...container.querySelectorAll('tbody tr[aria-selected="true"] strong')].map((node) => node.textContent)
}

async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => element.click())
  await settle()
}

async function search(container: HTMLElement, value: string): Promise<void> {
  await act(async () => {
    const element = query(container)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function choose(container: HTMLElement, label: string, value: string): Promise<void> {
  await act(async () => {
    const element = control<HTMLSelectElement>(container, label)
    element.value = value
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

describe('file workbench filters on loaded rows', () => {
  it('combines literal Key and type, then sorts matching rows without requests', async () => {
    const { client, fetcher } = fixture()
    const container = render(client)
    await settle()
    const reads = fetcher.mock.calls.length
    await search(container, '%2F+')
    expect(rowKeys(container)).toEqual([literalKey, pdfKey])
    await choose(container, '已加载文件排序', 'key-desc')
    expect(rowKeys(container)).toEqual([pdfKey, literalKey])
    await choose(container, '筛选文件类型', 'text')
    expect(rowKeys(container)).toEqual([literalKey])
    expect(container.textContent).toContain('筛选匹配 1 / 3 个已加载文件（仍有页面未加载）')
    await search(container, '/+')
    expect(rowKeys(container)).toEqual([])
    expect(control<HTMLInputElement>(container, '选择筛选结果').disabled).toBe(true)
    expect(container.textContent).toContain('已加载文件中没有符合筛选条件的结果')
    expect(fetcher.mock.calls).toHaveLength(reads)
  })

  it('uses the original cursor from an empty result and preserves the filter through refresh', async () => {
    const { client, fetcher } = fixture()
    const container = render(client)
    await settle()
    await search(container, 'TAIL')
    await choose(container, '筛选文件类型', 'text')
    expect(rowKeys(container)).toEqual([])
    await click(button(container, '加载更多'))
    expect(rowKeys(container)).toEqual([tailKey])
    expect(container.textContent).toContain('筛选匹配 1 / 4 个已加载文件（本次列表已加载完毕）')
    const continuation = fetcher.mock.calls.map(([url]) => new URL(String(url), 'http://localhost')).filter((url) => url.searchParams.has('marker'))
    expect(continuation.map((url) => url.searchParams.get('marker'))).toEqual([marker])
    await click(button(container, '刷新列表'))
    expect(query(container).value).toBe('TAIL')
    expect(control<HTMLSelectElement>(container, '筛选文件类型').value).toBe('text')
    expect(rowKeys(container)).toEqual([])
    expect(button(container, '加载更多').disabled).toBe(false)
  })

  it('prunes hidden selections and sends only the exact visible Keys to confirmation', async () => {
    const { client, fetcher, batch } = fixture()
    const container = render(client)
    await settle()
    const reads = fetcher.mock.calls.length
    await click(control(container, `选择 ${plainKey}`))
    await click(control(container, `选择 ${literalKey}`))
    await search(container, '%2f+')
    expect(selectedKeys(container)).toEqual([literalKey])
    expect(container.querySelector('.file-select-all-label')?.textContent).toBe('选择筛选结果')
    await click(control(container, '选择筛选结果'))
    expect(selectedKeys(container)).toEqual([literalKey, pdfKey])
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await click(button(container, '批量删除'))
    expect(confirm).toHaveBeenCalledWith(`将选中的 2 个对象移入回收站？\n\n完整 Key：\n${[literalKey, pdfKey].map((key) => JSON.stringify(key)).join('\n')}`)
    await click(button(container, '清除筛选'))
    expect(rowKeys(container)).toEqual([literalKey, pdfKey, plainKey])
    expect(selectedKeys(container)).toEqual([literalKey, pdfKey])
    expect(control<HTMLInputElement>(container, '选择已加载对象').checked).toBe(false)
    expect(container.querySelector('.file-select-all-label')?.textContent).toBe('选择已加载对象')
    expect(fetcher.mock.calls).toHaveLength(reads)
    expect(batch).not.toHaveBeenCalled()
  })

  it('keeps the complete receipt and limits failure selection to visible rows', async () => {
    const { client, fetcher, batch } = fixture()
    const container = render(client)
    await settle()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await click(control(container, '选择已加载对象'))
    await click(button(container, '批量删除'))
    const reads = fetcher.mock.calls.length
    await search(container, 'outside')
    expect(button(container, '选择筛选结果中的失败项').disabled).toBe(true)
    await search(container, '%2F+')
    await choose(container, '筛选文件类型', 'pdf')
    await click(button(container, '选择筛选结果中的失败项'))
    expect(selectedKeys(container)).toEqual([pdfKey])
    expect([...container.querySelectorAll('.batch-result-key')].map((node) => node.textContent)).toEqual([literalKey, pdfKey, plainKey])
    confirm.mockReturnValue(false)
    await click(button(container, '批量删除'))
    expect(confirm).toHaveBeenLastCalledWith(`将选中的 1 个对象移入回收站？\n\n完整 Key：\n${JSON.stringify(pdfKey)}`)
    expect(fetcher.mock.calls).toHaveLength(reads)
    expect(batch).toHaveBeenCalledTimes(1)
  })

  it.each([
    { ...location, path: 'docs/' },
    { ...location, view: 'mine' as const },
    { ...location, deleted: true },
  ])('resets selection and filters when the file scope changes: %j', async (target) => {
    const { client } = fixture()
    const container = render(client)
    await settle()
    await search(container, '%2f+')
    await choose(container, '筛选文件类型', 'text')
    await click(control(container, '选择筛选结果'))
    render(client, target)
    await settle()
    expect(query(container).value).toBe('')
    expect(control<HTMLSelectElement>(container, '筛选文件类型').value).toBe('all')
    expect(selectedKeys(container)).toEqual([])
    expect(rowKeys(container)).toEqual([literalKey, pdfKey, plainKey].map((key) => target.path + key))
  })

  it('retains the missing cursor warning when the filter has no matches', async () => {
    const { client } = fixture({ missingMarker: true })
    const container = render(client)
    await settle()
    await search(container, 'outside')
    expect(container.textContent).toContain('后续页面游标不可用')
    expect(button(container, '重新加载').disabled).toBe(false)
    expect([...container.querySelectorAll('button')].some((item) => item.textContent?.trim() === '加载更多')).toBe(false)
  })
})
