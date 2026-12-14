import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultClient, type VaultObject } from '../api/vault'
import type { FileLocation } from './files/fileLocation'
import { FilesPage } from './FilesPage'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const rootLocation: FileLocation = { path: '', view: 'all', deleted: false }
const specialKey = ' 资料%2F+?#.txt '
const marker = ' cursor%2F+?# 游标 '
const originalBlobText = Object.getOwnPropertyDescriptor(Blob.prototype, 'text')
let mounted: { container: HTMLDivElement; root: Root } | undefined

beforeEach(() => Object.defineProperty(Blob.prototype, 'text', { configurable: true, value: function (this: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(this)
  })
} }))

function object(key: string, size = 4): VaultObject {
  return { key, size, bucket: 'default', content_type: 'text/plain', etag: key, backend: 'local',
    created_at: '2026-11-27T00:00:00Z', updated_at: '2026-11-27T00:00:00Z' }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}

function text(body: string): Response {
  return new Response(body, { status: 206, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}

function deferred() {
  let resolve!: (response: Response) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<Response>((accept, refuse) => { resolve = accept; reject = refuse })
  return { promise, resolve, reject }
}

function fixture(read: (input: string, init?: RequestInit) => Promise<Response> = async () => text('current preview'), token = 'original-token') {
  const preview = vi.fn(read)
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname === '/v1/folders') return json({ prefix: '', items: [] })
    if (url.pathname === '/v1/files') {
      const prefix = url.searchParams.get('prefix') ?? ''
      const next = url.searchParams.has('marker')
      return json({ objects: next ? [object(`${prefix}tail.txt`)] : [
        object(prefix + specialKey, 8), object(`${prefix}zebra.txt`, 5), object(`${prefix}alpha.txt`, 3),
      ], has_more: !next, ...(!next ? { next_marker: marker } : {}) })
    }
    if (url.searchParams.get('representation') === 'content') return preview(String(input), init)
    throw new Error('unexpected request in quick preview fixture')
  })
  return { client: new VaultClient('/v1', () => token, fetcher), fetcher, preview }
}

function render(client: VaultClient, location = rootLocation, onOpenObject = vi.fn()): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<FilesPage client={client} location={location} onOpenObject={onOpenObject} />))
  return mounted.container
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!found) throw new Error(`missing button ${label}`)
  return found
}

function labelled<T extends HTMLElement>(container: HTMLElement, label: string): T {
  const found = [...container.querySelectorAll<T>('[aria-label]')].find((item) => item.getAttribute('aria-label') === label)
  if (!found) throw new Error(`missing control ${label}`)
  return found
}

function quickPanel(container: HTMLElement): HTMLElement | undefined {
  return [...container.querySelectorAll<HTMLElement>('[aria-labelledby]')].find((item) =>
    item.getAttribute('aria-labelledby')?.split(' ').some((id) => document.getElementById(id)?.textContent === '快速预览'))
}

function rowKeys(container: HTMLElement): Array<string | null> {
  return [...container.querySelectorAll('tbody tr strong')].map((node) => node.textContent)
}

async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => element.click())
  await settle()
}

async function search(container: HTMLElement, query: string): Promise<void> {
  await act(async () => {
    const input = labelled<HTMLInputElement>(container, '筛选已加载文件')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function sort(container: HTMLElement, mode: string): Promise<void> {
  await act(async () => {
    const select = labelled<HTMLSelectElement>(container, '已加载文件排序')
    select.value = mode
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

async function finish(pending: ReturnType<typeof deferred>, body: string): Promise<void> {
  await act(async () => { pending.resolve(text(body)); await pending.promise })
  await settle()
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  if (originalBlobText) Object.defineProperty(Blob.prototype, 'text', originalBlobText)
  else Reflect.deleteProperty(Blob.prototype, 'text')
  vi.restoreAllMocks()
})

describe('explicit activity-list quick previews', () => {
  it('does not prefetch and reads one exact literal Key through the authenticated Range preview path', async () => {
    const { client, preview, fetcher } = fixture(async () => text('literal original preview'))
    const open = vi.fn()
    const container = render(client, rootLocation, open)
    await settle()
    expect(preview).not.toHaveBeenCalled()
    expect(quickPanel(container)).toBeUndefined()
    const before = fetcher.mock.calls.length
    const trigger = labelled<HTMLButtonElement>(container, `预览 ${specialKey}`)
    expect(trigger.textContent).toBe('预览')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    act(() => trigger.focus())
    await click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(preview).toHaveBeenCalledTimes(1)
    const [path, init] = preview.mock.calls[0]
    expect(path).toBe('/v1/files/%20%E8%B5%84%E6%96%99%252F%2B%3F%23.txt%20?representation=content')
    expect(init?.method ?? 'GET').toBe('GET')
    expect(init?.credentials).toBe('same-origin')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer original-token')
    expect(init?.headers).toEqual(expect.objectContaining({ Range: 'bytes=0-4095', Accept: '*/*', Authorization: 'Bearer original-token' }))
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(quickPanel(container)?.textContent).toContain('literal original preview')
    expect(quickPanel(container)?.querySelector('.file-quick-preview-key code')?.textContent).toBe(specialKey)
    expect(quickPanel(container)?.textContent).toContain('前 4 KiB')
    expect(document.activeElement).toBe(quickPanel(container)?.querySelector('h2'))
    expect(fetcher).toHaveBeenCalledTimes(before + 1)
    expect(open).not.toHaveBeenCalled()
    expect(fetcher.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true)
  })

  it('aborts explicit close, restores trigger focus and ignores a late old result after reopening the same Key', async () => {
    const old = deferred()
    const next = deferred()
    let attempts = 0
    const { client, preview } = fixture(() => ++attempts === 1 ? old.promise : next.promise)
    const container = render(client)
    await settle()
    const trigger = labelled<HTMLButtonElement>(container, `预览 ${specialKey}`)
    act(() => trigger.focus())
    await click(trigger)
    const firstSignal = preview.mock.calls[0][1]?.signal
    const close = button(container, '关闭快速预览')
    act(() => close.focus())
    await click(close)
    expect(firstSignal?.aborted).toBe(true)
    expect(quickPanel(container)).toBeUndefined()
    expect(document.activeElement).toBe(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await click(trigger)
    expect(preview).toHaveBeenCalledTimes(2)
    expect(preview.mock.calls[1][1]?.signal?.aborted).toBe(false)
    await finish(next, 'new same-key preview')
    await finish(old, 'obsolete same-key preview')
    expect(quickPanel(container)?.textContent).toContain('new same-key preview')
    expect(container.textContent).not.toContain('obsolete same-key preview')
    expect(preview).toHaveBeenCalledTimes(2)
  })

  it('switches target within the loaded scope and ignores an obsolete rejection', async () => {
    const old = deferred()
    const { client, preview } = fixture((input) => input.includes('alpha.txt') ? Promise.resolve(text('alpha current body')) : old.promise)
    const container = render(client)
    await settle()
    await click(labelled(container, `预览 ${specialKey}`))
    const oldSignal = preview.mock.calls[0][1]?.signal
    await click(labelled(container, '预览 alpha.txt'))
    expect(oldSignal?.aborted).toBe(true)
    expect(quickPanel(container)?.textContent).toContain('alpha current body')
    await act(async () => { old.reject(new TypeError('obsolete preview failure')); await old.promise.catch(() => undefined) })
    await settle()
    expect(quickPanel(container)?.textContent).toContain('alpha current body')
    expect(container.textContent).not.toContain('obsolete preview failure')
    expect(preview).toHaveBeenCalledTimes(2)
  })

  it('keeps visible previews through local sorting and pagination, then closes on filtering without stealing input focus', async () => {
    const { client, preview, fetcher } = fixture()
    const container = render(client)
    await settle()
    await click(labelled(container, '选择 alpha.txt'))
    await click(labelled(container, `预览 ${specialKey}`))
    const before = fetcher.mock.calls.length
    await search(container, 'txt')
    await sort(container, 'key-desc')
    expect(quickPanel(container)?.textContent).toContain('current preview')
    expect(fetcher).toHaveBeenCalledTimes(before)
    await click(button(container, '加载更多'))
    expect(preview).toHaveBeenCalledTimes(1)
    expect(quickPanel(container)).toBeDefined()
    expect(rowKeys(container)).toEqual(['zebra.txt', 'tail.txt', 'alpha.txt', specialKey])
    expect(labelled<HTMLInputElement>(container, '选择 alpha.txt').checked).toBe(true)
    const continuation = fetcher.mock.calls.map(([input]) => new URL(String(input), 'http://localhost')).filter((url) => url.searchParams.has('marker'))
    expect(continuation.map((url) => url.searchParams.get('marker'))).toEqual([marker])
    const input = labelled<HTMLInputElement>(container, '筛选已加载文件')
    act(() => input.focus())
    await search(container, 'alpha')
    expect(quickPanel(container)).toBeUndefined()
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('alpha')
    expect(labelled<HTMLSelectElement>(container, '已加载文件排序').value).toBe('key-desc')
    expect(labelled<HTMLInputElement>(container, '选择 alpha.txt').checked).toBe(true)
    expect(container.textContent).toContain('筛选匹配 1 / 4 个已加载文件')
    await click(button(container, '清除筛选'))
    expect(rowKeys(container)).toEqual(['zebra.txt', 'tail.txt', 'alpha.txt', specialKey])
    expect(quickPanel(container)).toBeUndefined()
    expect(preview).toHaveBeenCalledTimes(1)
  })

  it('closes and aborts on same-scope refresh while retaining local filter and sort choices', async () => {
    const pending = deferred()
    const { client, preview } = fixture(() => pending.promise)
    const container = render(client)
    await settle()
    await search(container, 'txt')
    await sort(container, 'key-asc')
    await click(labelled(container, `预览 ${specialKey}`))
    const signal = preview.mock.calls[0][1]?.signal
    await click(button(container, '刷新列表'))
    expect(quickPanel(container)).toBeUndefined()
    expect(signal?.aborted).toBe(true)
    expect(labelled<HTMLInputElement>(container, '筛选已加载文件').value).toBe('txt')
    expect(labelled<HTMLSelectElement>(container, '已加载文件排序').value).toBe('key-asc')
    await finish(pending, 'obsolete pre-refresh preview')
    expect(quickPanel(container)).toBeUndefined()
    expect(container.textContent).not.toContain('obsolete pre-refresh preview')
    expect(preview).toHaveBeenCalledTimes(1)
  })

  it('keeps a current preview error local and retries only through its explicit retry action', async () => {
    let attempts = 0
    const { client, preview } = fixture(async () => ++attempts === 1
      ? new Response(JSON.stringify({ error: { code: 'AccessDenied', message: 'preview denied' } }), { status: 403 })
      : text('manual retry body'))
    const container = render(client)
    await settle()
    await sort(container, 'key-desc')
    await click(labelled(container, '选择 alpha.txt'))
    await click(labelled(container, `预览 ${specialKey}`))
    expect(quickPanel(container)?.textContent).toContain('没有访问权限')
    expect(quickPanel(container)?.textContent).toContain('preview denied')
    expect(labelled<HTMLInputElement>(container, '筛选已加载文件').disabled).toBe(false)
    await settle()
    expect(preview).toHaveBeenCalledTimes(1)
    await click(button(quickPanel(container)!, '重试'))
    expect(preview).toHaveBeenCalledTimes(2)
    expect(quickPanel(container)?.textContent).toContain('manual retry body')
    expect(labelled<HTMLSelectElement>(container, '已加载文件排序').value).toBe('key-desc')
    expect(labelled<HTMLInputElement>(container, '选择 alpha.txt').checked).toBe(true)
  })
})

describe('quick preview browsing ownership', () => {
  it.each(['path', 'view', 'client', 'recycle', 'unmount'] as const)('closes on %s changes and does not revive after an old response or A to B to A', async (change) => {
    const old = deferred()
    const previous = fixture(() => old.promise)
    const replacement = fixture(undefined, 'replacement-token')
    const container = render(previous.client)
    await settle()
    await click(labelled(container, `预览 ${specialKey}`))
    const signal = previous.preview.mock.calls[0][1]?.signal
    if (change === 'path') render(previous.client, { ...rootLocation, path: 'docs/' })
    if (change === 'view') render(previous.client, { ...rootLocation, view: 'mine' })
    if (change === 'client') render(replacement.client)
    if (change === 'recycle') render(previous.client, { ...rootLocation, deleted: true })
    if (change === 'unmount') { act(() => mounted?.root.unmount()); mounted = undefined }
    expect(quickPanel(container)).toBeUndefined()
    expect(signal?.aborted).toBe(true)
    await settle()
    if (change === 'recycle') expect([...container.querySelectorAll('button')].some((item) => item.getAttribute('aria-label')?.startsWith('预览 '))).toBe(false)
    if (change !== 'unmount') { render(previous.client); await settle() }
    await finish(old, 'obsolete scope preview')
    expect(quickPanel(container)).toBeUndefined()
    expect(container.textContent).not.toContain('obsolete scope preview')
    expect(previous.preview).toHaveBeenCalledTimes(1)
    expect(replacement.preview).not.toHaveBeenCalled()
    if (change === 'unmount') container.remove()
  })
})
