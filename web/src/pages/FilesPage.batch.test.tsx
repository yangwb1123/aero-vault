import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultClient, type VaultObject } from '../api/vault'
import type { FileLocation } from './files/fileLocation'
import { FilesPage } from './FilesPage'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const keys = ['ok.txt', ' denied%2F+?# 中文.txt ', 'not-confirmed.txt']
const location: FileLocation = { path: '', view: 'all', deleted: false }
let mounted: { container: HTMLDivElement; root: Root } | undefined

function object(key: string): VaultObject {
  return { key, bucket: 'default', size: 4, etag: 'etag', backend: 'local',
    created_at: '2026-11-16T10:00:00Z', updated_at: '2026-11-16T10:00:00Z' }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}

function fixture(batch: (path: string, init: RequestInit) => Promise<Response>) {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname.startsWith('/v1/batch/')) return batch(url.pathname, init ?? {})
    const prefix = url.searchParams.get('prefix') ?? ''
    return json(url.pathname === '/v1/files'
      ? { objects: (prefix ? [`${prefix}current.txt`] : keys).map(object), has_more: false }
      : { prefix: '', items: [] })
  })
  return { client: new VaultClient('/v1', () => 'token', fetcher as typeof fetch), fetcher }
}

function render(client: VaultClient, target: FileLocation = location): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<FilesPage client={client} location={target} onOpenObject={() => undefined} />))
  return mounted.container
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!found) throw new Error(`missing button ${label}`)
  return found
}

function checkbox(container: HTMLElement, key?: string): HTMLInputElement {
  const label = key === undefined ? '选择已加载对象' : `选择 ${key}`
  const found = [...container.querySelectorAll<HTMLInputElement>('input')].find((item) => item.getAttribute('aria-label') === label)
  if (!found) throw new Error(`missing checkbox ${label}`)
  return found
}

function field(container: HTMLElement, placeholder: string): HTMLInputElement {
  const found = [...container.querySelectorAll<HTMLInputElement>('input')].find((item) => item.placeholder === placeholder)
  if (!found) throw new Error(`missing field ${placeholder}`)
  return found
}

async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => { element.click(); await Promise.resolve() })
  await settle()
}

async function input(element: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline })
  return { promise, resolve, reject }
}

beforeEach(() => { vi.spyOn(window, 'confirm').mockReturnValue(true) })
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

describe('batch delete and tag receipts', () => {
  it('lists every literal selected Key and cancellation keeps selection without a request', async () => {
    const batch = vi.fn(async () => json({ results: [] }))
    const { client } = fixture(batch)
    const container = render(client)
    await settle()
    await click(checkbox(container))
    const selected = [...container.querySelectorAll('.batch-selection code')].map((node) => node.textContent)
    expect(selected).toEqual(keys)
    vi.mocked(window.confirm).mockReturnValue(false)
    await click(button(container, '批量删除'))
    expect(window.confirm).toHaveBeenCalledWith(`将选中的 3 个对象移入回收站？\n\n完整 Key：\n${keys.map((key) => JSON.stringify(key)).join('\n')}`)
    expect(batch).not.toHaveBeenCalled()
    for (const key of keys) expect(checkbox(container, key).checked).toBe(true)
  })

  it('confirms the actual complete tag collection, preserves values and snapshots before confirmation', async () => {
    const batch = vi.fn(async () => json({ results: keys.map((key) => ({ key })) }))
    const { client, fetcher } = fixture(batch)
    const container = render(client)
    await settle()
    await click(checkbox(container))
    await input(field(container, '标签键'), '  mode  ')
    const value = ' 原值 "中文" +%2F?# '
    await input(field(container, '标签值'), value)
    vi.mocked(window.confirm).mockImplementation(() => {
      checkbox(container, keys[0]).click()
      return true
    })
    await click(button(container, '替换标签'))
    const text = vi.mocked(window.confirm).mock.calls[0][0] ?? ''
    expect(text).toContain('3 个对象替换全部标签')
    expect(text).toContain(JSON.stringify({ mode: value }))
    expect(text).toContain('未列出的旧标签将被移除')
    for (const key of keys) expect(text).toContain(JSON.stringify(key))
    expect(batch).toHaveBeenCalledExactlyOnceWith('/v1/batch/tag', expect.objectContaining({
      body: JSON.stringify({ keys, tags: { mode: value } }),
    }))
    expect(container.querySelector('.batch-tag-snapshot pre')?.textContent).toBe(JSON.stringify({ mode: value }, null, 2))
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/tags'))).toBe(false)
  })

  it('retains per-Key outcomes, selects only non-successes and never writes from result controls', async () => {
    const batch = vi.fn(async () => json({ results: [
      { key: keys[0], deleted: true }, { key: keys[1], deleted: false, error: 'permission denied' },
    ] }))
    const { client, fetcher } = fixture(batch)
    const container = render(client)
    await settle()
    await click(checkbox(container))
    await click(button(container, '批量删除'))
    const panel = container.querySelector('[aria-label="批量操作结果"]')!
    expect(panel.textContent).toContain('已确认成功 1 个，服务端报告失败 1 个，结果未确认 1 个')
    expect([...panel.querySelectorAll('.batch-result-key')].map((node) => node.textContent)).toEqual(keys)
    expect(panel.textContent).toContain('permission denied')
    expect(checkbox(container, keys[0]).checked).toBe(false)
    expect(checkbox(container, keys[1]).checked).toBe(true)
    expect(checkbox(container, keys[2]).checked).toBe(true)
    await click(button(container, '选择服务端报告失败项'))
    expect(checkbox(container, keys[1]).checked).toBe(true)
    expect(checkbox(container, keys[2]).checked).toBe(false)
    const reads = fetcher.mock.calls.length
    await click(button(container, '刷新列表核对'))
    expect(fetcher.mock.calls.length).toBeGreaterThan(reads)
    expect(container.querySelector('[aria-label="批量操作结果"]')).not.toBeNull()
    await click(button(container, '关闭结果'))
    expect(container.querySelector('[aria-label="批量操作结果"]')).toBeNull()
    expect(batch).toHaveBeenCalledTimes(1)
  })

  it('preserves the previous receipt when the next confirmation is cancelled', async () => {
    const batch = vi.fn(async () => json({ results: keys.map((key) => ({ key, deleted: false, error: 'denied' })) }))
    const { client } = fixture(batch)
    const container = render(client)
    await settle()
    await click(checkbox(container))
    await click(button(container, '批量删除'))
    const previous = container.querySelector('[aria-label="批量操作结果"]')?.innerHTML
    vi.mocked(window.confirm).mockReturnValue(false)
    await input(field(container, '标签键'), 'new-tag')
    await click(button(container, '替换标签'))
    expect(batch).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[aria-label="批量操作结果"]')?.innerHTML).toBe(previous)
    for (const key of keys) expect(checkbox(container, key).checked).toBe(true)
  })

  it.each(['network', 'invalid'])('keeps all outcomes uncertain for %s failures and refreshes without automatic replay', async (failure) => {
    const batch = vi.fn(async () => {
      if (failure === 'network') throw new TypeError('connection lost')
      return json({ results: [{ key: 'outside-selection.txt', deleted: true }] })
    })
    const { client, fetcher } = fixture(batch)
    const container = render(client)
    await settle()
    await click(checkbox(container))
    const reads = fetcher.mock.calls.length
    await click(button(container, '批量删除'))
    expect(container.querySelector('.batch-result-summary')?.textContent).toContain('已确认成功 0 个，服务端报告失败 0 个，结果未确认 3 个')
    expect(button(container, '选择服务端报告失败项').disabled).toBe(true)
    expect(fetcher.mock.calls.length).toBeGreaterThan(reads + 1)
    for (const key of keys) expect(checkbox(container, key).checked).toBe(true)
    expect(batch).toHaveBeenCalledTimes(1)
  })

  it('shares a synchronous submission lock between delete and tag before React rerenders', async () => {
    const pending = deferred<Response>()
    const batch = vi.fn(() => pending.promise)
    const { client } = fixture(batch)
    const container = render(client)
    await settle()
    await click(checkbox(container))
    await input(field(container, '标签键'), 'mode')
    const remove = button(container, '批量删除')
    const tag = button(container, '替换标签')
    act(() => { remove.click(); tag.click(); remove.click() })
    expect(batch).toHaveBeenCalledTimes(1)
    expect(window.confirm).toHaveBeenCalledTimes(1)
    expect(checkbox(container).disabled).toBe(true)
    await act(async () => { pending.resolve(json({ results: keys.map((key) => ({ key, deleted: true })) })); await pending.promise })
    await settle()
    expect(container.querySelector('.batch-result-summary')?.textContent).toContain('已确认成功 3 个')
  })

  it('fences A to B to A generations and never lets old finally release a newer request lock', async () => {
    const old = deferred<Response>()
    const current = deferred<Response>()
    const batch = vi.fn().mockImplementationOnce(() => old.promise).mockImplementationOnce(() => current.promise)
    const { client } = fixture(batch)
    const container = render(client)
    await settle()
    await click(checkbox(container))
    await click(button(container, '批量删除'))
    render(client, { ...location, path: 'docs/' })
    await settle()
    expect(container.querySelector('[aria-label="批量操作结果"]')).toBeNull()
    render(client)
    await settle()
    await click(checkbox(container))
    await click(button(container, '批量删除'))
    await act(async () => { old.reject(new TypeError('old request')); await Promise.resolve() })
    await settle()
    expect(container.querySelector('[aria-label="批量操作结果"]')).toBeNull()
    expect(button(container, '批量删除').disabled).toBe(true)
    expect(checkbox(container).disabled).toBe(true)
    await act(async () => { current.resolve(json({ results: keys.map((key) => ({ key, deleted: true })) })); await current.promise })
    await settle()
    expect(container.querySelector('.batch-result-summary')?.textContent).toContain('已确认成功 3 个')
    expect(batch).toHaveBeenCalledTimes(2)
  })

  it('drops an in-flight receipt after client replacement without refreshing the new identity', async () => {
    const pending = deferred<Response>()
    const previous = fixture(vi.fn(() => pending.promise))
    const next = fixture(vi.fn(async () => json({ results: [] })))
    const container = render(previous.client)
    await settle()
    await click(checkbox(container))
    await click(button(container, '批量删除'))
    render(next.client)
    await settle()
    const nextCalls = next.fetcher.mock.calls.length
    await act(async () => { pending.resolve(json({ results: keys.map((key) => ({ key, deleted: true })) })); await pending.promise })
    await settle()
    expect(container.querySelector('[aria-label="批量操作结果"]')).toBeNull()
    expect(next.fetcher.mock.calls).toHaveLength(nextCalls)
    expect(checkbox(container).checked).toBe(false)
  })

  it.each([
    { ...location, view: 'mine' as const },
    { ...location, deleted: true },
    { ...location, find: '' },
  ])('invalidates a pending batch on view, recycle or find navigation: %j', async (target) => {
    const pending = deferred<Response>()
    const batch = vi.fn(() => pending.promise)
    const { client, fetcher } = fixture(batch)
    const container = render(client)
    await settle()
    await click(checkbox(container))
    await click(button(container, '批量删除'))
    render(client, target)
    await settle()
    const reads = fetcher.mock.calls.length
    await act(async () => { pending.resolve(json({ results: keys.map((key) => ({ key, deleted: true })) })); await pending.promise })
    await settle()
    expect(container.querySelector('[aria-label="批量操作结果"]')).toBeNull()
    expect(fetcher.mock.calls).toHaveLength(reads)
    expect(batch).toHaveBeenCalledTimes(1)
    render(client)
    await settle()
    expect(container.querySelector('[aria-label="批量操作结果"]')).toBeNull()
    expect(checkbox(container).checked).toBe(false)
  })
})
