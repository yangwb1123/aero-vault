import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultClient, type VaultObject } from '../api/vault'
import { FilesPage } from './FilesPage'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const object = (key: string): VaultObject => ({
  bucket: 'default', key, size: 4, etag: 'etag', backend: 'local',
  created_at: '2026-10-06T10:00:00Z', updated_at: '2026-10-06T10:00:00Z',
})
let mounted: { container: HTMLDivElement; root: Root } | undefined

beforeEach(() => { vi.spyOn(window, 'confirm').mockReturnValue(true) })
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

function render(client: VaultClient): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<FilesPage client={client} onOpenObject={() => undefined} />))
  return mounted.container
}

async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const result = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!result) throw new Error(`missing ${label}`)
  return result
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => { element.click(); await Promise.resolve() })
  await settle()
}

function checkbox(container: HTMLElement, label = '选择已加载对象'): HTMLInputElement {
  const result = [...container.querySelectorAll<HTMLInputElement>('input')].find((input) => input.getAttribute('aria-label') === label)
  if (!result) throw new Error(`missing checkbox ${label}`)
  return result
}

function recycleToggle(container: HTMLElement): HTMLElement {
  const toggle = container.querySelector<HTMLElement>('.deleted-toggle [role="switch"]')
    ?? container.querySelector<HTMLElement>('.deleted-toggle input')
  if (!toggle) throw new Error('missing recycle toggle')
  return toggle
}

function receiptRow(container: HTMLElement, key: string): HTMLElement {
  const row = [...container.querySelectorAll<HTMLElement>('.batch-result-row')]
    .find((item) => item.querySelector('.batch-result-key')?.textContent === key)
  if (!row) throw new Error(`missing receipt row ${key}`)
  return row
}

function response(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((accept) => { resolve = accept })
  return { promise, resolve }
}

async function enterRecycle(client: VaultClient): Promise<HTMLElement> {
  const container = render(client)
  await settle()
  await click(recycleToggle(container))
  return container
}

describe('recycle selection and restoration', () => {
  it('restores only checked files, clears successes and never offers destructive/tag actions', async () => {
    const remaining = new Set(['a.txt', 'b.txt', 'not-selected.txt'])
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/restore')) {
        remaining.delete(decodeURIComponent(url.pathname.split('/').at(-2) || ''))
        return response({ status: 'restored' })
      }
      return response(url.pathname === '/v1/files'
        ? { objects: url.searchParams.get('deleted') ? [...remaining].map(object) : [], has_more: false }
        : { prefix: '', items: [] })
    })
    const container = await enterRecycle(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await click(checkbox(container, '选择 a.txt'))
    await click(checkbox(container, '选择 b.txt'))
    expect(container.textContent).not.toContain('批量删除')
    expect(container.textContent).not.toContain('替换标签')
    expect([...container.querySelectorAll('.batch-selected-keys code')].map((item) => item.textContent)).toEqual(['a.txt', 'b.txt'])
    await click(button(container, '恢复所选'))
    const mutations = fetcher.mock.calls.filter(([input]) => String(input).endsWith('/restore'))
    expect(mutations.map(([input]) => String(input))).toEqual(['/v1/files/a.txt/restore', '/v1/files/b.txt/restore'])
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('2 个文件'))
    expect(container.textContent).toContain('已恢复 2 个文件')
    expect(container.textContent).toContain('not-selected.txt')
    expect(container.querySelector('tbody')?.textContent).not.toContain('a.txt')
    expect(container.querySelector('tbody')?.textContent).not.toContain('b.txt')
    expect([...container.querySelectorAll('.batch-result-key')].map((item) => item.textContent)).toEqual(['a.txt', 'b.txt'])
    expect(container.textContent).not.toContain('已选择')
  })

  it('retains only failures with API reasons and retries just those keys', async () => {
    const remaining = new Set(['ok.txt', 'failed.txt'])
    let attempts = 0
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/failed.txt/restore') && ++attempts === 1) {
        return response({ error: { code: 'QuotaExceeded', message: '配额不足' } }, 507)
      }
      if (url.pathname.endsWith('/restore')) {
        remaining.delete(url.pathname.split('/').at(-2) || '')
        return response({ status: 'restored' })
      }
      return response(url.pathname === '/v1/files'
        ? { objects: url.searchParams.get('deleted') ? [...remaining].map(object) : [], has_more: false }
        : { prefix: '', items: [] })
    })
    const container = await enterRecycle(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await click(checkbox(container))
    await click(button(container, '恢复所选'))
    expect(container.textContent).toContain('已恢复 1 个文件，1 个失败，0 个结果未确认。')
    const failedRow = [...container.querySelectorAll('.batch-result-row')].find((row) => row.querySelector('code')?.textContent === 'failed.txt')
    expect(failedRow?.querySelector('.batch-result-key')?.textContent).toBe('failed.txt')
    expect(failedRow?.querySelector('.batch-result-reason')?.textContent).toContain('配额不足')
    expect(checkbox(container, '选择 failed.txt').checked).toBe(true)
    expect(container.querySelector('tbody')?.textContent).not.toContain('ok.txt')
    expect([...container.querySelectorAll('.batch-result-key')].map((item) => item.textContent)).toEqual(['ok.txt', 'failed.txt'])
    await click(button(container, '恢复所选'))
    const paths = fetcher.mock.calls.filter(([input]) => String(input).endsWith('/restore')).map(([input]) => String(input))
    expect(paths).toEqual(['/v1/files/ok.txt/restore', '/v1/files/failed.txt/restore', '/v1/files/failed.txt/restore'])
    expect(container.textContent).toContain('已恢复 1 个文件')
    expect(container.textContent).not.toContain('配额不足')
  })

  it('honors confirmation cancellation', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => response(String(input).includes('/files?')
      ? { objects: [object('a.txt')], has_more: false } : { prefix: '', items: [] }))
    const container = await enterRecycle(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await click(checkbox(container))
    vi.mocked(window.confirm).mockReturnValue(false)
    await click(button(container, '恢复所选'))
    expect(fetcher.mock.calls.some(([input]) => String(input).endsWith('/restore'))).toBe(false)
    expect(checkbox(container, '选择 a.txt').checked).toBe(true)
  })

  it('selects only loaded pages and preserves mine while loading another page', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/restore')) return response({ status: 'restored' })
      if (url.pathname === '/v1/folders') return response({ prefix: '', items: [] })
      if (!url.searchParams.has('deleted')) return response({ objects: [], has_more: false })
      return response(url.searchParams.has('marker')
        ? { objects: [object('second.txt')], has_more: false }
        : { objects: [object('first.txt')], has_more: true, next_marker: 'first.txt' })
    })
    const container = await enterRecycle(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await click(button(container, '我的文件'))
    await click(checkbox(container))
    expect(container.textContent).toContain('已选择 1 个回收站文件')
    await click(button(container, '加载更多'))
    expect(checkbox(container, '选择 second.txt').checked).toBe(false)
    await click(checkbox(container, '选择 second.txt'))
    expect(container.textContent).toContain('已选择 2 个回收站文件')
    await click(button(container, '恢复所选'))
    expect(fetcher.mock.calls.filter(([input]) => String(input).endsWith('/restore'))).toHaveLength(2)
    const continuation = fetcher.mock.calls.find(([input]) => String(input).includes('marker='))
    expect(String(continuation?.[0])).toContain('view=mine')
  })

  it('disables selection and prevents duplicate submission while a restore is pending', async () => {
    const pending = deferred<Response>()
    const fetcher = vi.fn((input: RequestInfo | URL) => String(input).endsWith('/restore')
      ? pending.promise : Promise.resolve(response(String(input).includes('/files?')
        ? { objects: [object('a.txt')], has_more: false } : { prefix: '', items: [] })))
    const container = await enterRecycle(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await click(checkbox(container))
    const restore = button(container, '恢复所选')
    await act(async () => { restore.click(); restore.click() })
    await settle()
    expect(window.confirm).toHaveBeenCalledTimes(1)
    expect(checkbox(container).disabled).toBe(true)
    expect(checkbox(container, '选择 a.txt').disabled).toBe(true)
    expect(button(container, '恢复所选').disabled).toBe(true)
    await click(button(container, '恢复所选'))
    expect(fetcher.mock.calls.filter(([input]) => String(input).endsWith('/restore'))).toHaveLength(1)
    await act(async () => { pending.resolve(response({ status: 'restored' })); await pending.promise })
  })

  it.each(['view', 'path', 'client', 'mode', 'unmount'] as const)('stops queued restores after %s changes', async (scope) => {
    const pending = deferred<Response>()
    const fetcher = vi.fn((input: RequestInfo | URL) => String(input).endsWith('/restore')
      ? pending.promise : Promise.resolve(response(String(input).includes('/files?')
        ? { objects: [object('a.txt'), object('b.txt')], has_more: false } : { prefix: '', items: [] })))
    const container = await enterRecycle(new VaultClient('/v1', () => 'old-token', fetcher as typeof fetch))
    await click(checkbox(container))
    await click(button(container, '恢复所选'))
    if (scope === 'view') await click(button(container, '我的文件'))
    if (scope === 'mode') await click(recycleToggle(container))
    if (scope === 'client') {
      render(new VaultClient('/new/v1', () => 'new-token', async () => response({ objects: [], has_more: false })))
      await settle()
    }
    if (scope === 'path') {
      const input = container.querySelector<HTMLInputElement>('input[placeholder="目录路径，例如 team/docs/"]')
      if (!input) throw new Error('missing path input')
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'docs/')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await click(button(container, '进入'))
    }
    if (scope === 'unmount') { act(() => mounted?.root.unmount()); mounted = undefined }
    const requestsAfterScopeChange = fetcher.mock.calls.length
    await act(async () => { pending.resolve(response({ status: 'restored' })); await pending.promise })
    await settle()
    expect(fetcher.mock.calls.filter(([input]) => String(input).endsWith('/restore'))).toHaveLength(1)
    expect(fetcher.mock.calls).toHaveLength(requestsAfterScopeChange)
    expect(container.textContent).not.toContain('已恢复')
    expect(container.textContent).not.toContain('已选择')
    if (scope === 'unmount') container.remove()
  })

  it('confirms a frozen complete literal Key list before sending, despite a selection change inside confirmation', async () => {
    const keys = [' 资料%2F+?# /file\n".txt ', 'other.txt']
    const remaining = new Set(keys)
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/restore')) {
        remaining.delete(decodeURIComponent(url.pathname.slice('/v1/files/'.length, -'/restore'.length)))
        return response({ status: 'restored' })
      }
      return response(url.pathname === '/v1/files'
        ? { objects: url.searchParams.has('deleted') ? [...remaining].map(object) : [], has_more: false }
        : { prefix: '', items: [] })
    })
    const container = await enterRecycle(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await click(checkbox(container))
    expect([...container.querySelectorAll('.batch-selected-keys code')].map((item) => item.textContent)).toEqual(keys)
    vi.mocked(window.confirm).mockImplementation(() => { checkbox(container, `选择 ${keys[0]}`).click(); return true })
    await click(button(container, '恢复所选'))
    expect(window.confirm).toHaveBeenCalledExactlyOnceWith(`恢复选中的 2 个文件？已有同名活动文件时，服务端会拒绝恢复。\n\n完整 Key：\n${keys.map((key) => JSON.stringify(key)).join('\n')}`)
    const restored = fetcher.mock.calls.filter(([input]) => String(input).endsWith('/restore'))
      .map(([input]) => decodeURIComponent(new URL(String(input), 'http://localhost').pathname.slice('/v1/files/'.length, -'/restore'.length)))
    expect(restored).toEqual(keys)
    expect([...container.querySelectorAll('.batch-result-key')].map((item) => item.textContent)).toEqual(keys)
    expect(container.querySelector('tbody')?.textContent).not.toContain(keys[0])
  })

  it('reports all mixed outcomes, continues after unknown results and only retains explicit failures for subsequent selection', async () => {
    const keys = ['ok.txt', 'denied.txt', 'quota.txt', 'network.txt', 'server.txt', 'after.txt']
    const remaining = new Set(keys)
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/restore')) {
        const key = url.pathname.split('/').at(-2)!
        if (key === 'denied.txt') return response({ error: { code: 'AccessDenied', message: '无恢复权限' } }, 403)
        if (key === 'quota.txt') return response({ error: { code: 'QuotaExceeded', message: '恢复配额不足' } }, 507)
        if (key === 'server.txt') return response({ error: { code: 'InternalError', message: 'request did not complete' } }, 500)
        remaining.delete(key)
        if (key === 'network.txt') throw new TypeError('response lost after a possible restore')
        return response({ status: 'restored' })
      }
      return response(url.pathname === '/v1/files'
        ? { objects: url.searchParams.has('deleted') ? [...remaining].map(object) : [], has_more: false }
        : { prefix: '', items: [] })
    })
    const container = await enterRecycle(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await click(checkbox(container))
    await click(button(container, '恢复所选'))
    expect(container.querySelector('.batch-result-summary')?.textContent).toBe('已恢复 2 个文件，2 个失败，2 个结果未确认。')
    expect([...container.querySelectorAll('.batch-result-key')].map((item) => item.textContent)).toEqual(keys)
    for (const key of ['ok.txt', 'after.txt']) expect(receiptRow(container, key).textContent).toContain('已确认成功')
    for (const key of ['denied.txt', 'quota.txt']) expect(receiptRow(container, key).textContent).toContain('服务端报告失败')
    for (const key of ['network.txt', 'server.txt']) expect(receiptRow(container, key).textContent).toContain('结果未确认')
    expect(receiptRow(container, 'denied.txt').querySelector('.batch-result-reason')?.textContent).toContain('无恢复权限')
    expect(receiptRow(container, 'quota.txt').querySelector('.batch-result-reason')?.textContent).toContain('恢复配额不足')
    for (const key of ['denied.txt', 'quota.txt']) expect(checkbox(container, `选择 ${key}`).checked).toBe(true)
    expect(checkbox(container, '选择 server.txt').checked).toBe(false)
    expect(container.querySelector('tbody')?.textContent).not.toContain('network.txt')
    const writes = () => fetcher.mock.calls.filter(([input]) => String(input).endsWith('/restore'))
    expect(writes().map(([input]) => String(input).split('/').at(-2))).toEqual(keys)
    await click(button(container, '选择服务端报告失败项'))
    const reads = fetcher.mock.calls.length
    await click(button(container, '刷新列表核对'))
    expect(fetcher.mock.calls.length).toBeGreaterThan(reads)
    expect(checkbox(container, '选择 server.txt').checked).toBe(false)
    expect(container.querySelector('[aria-label="批量操作结果"]')).not.toBeNull()
    await click(button(container, '关闭结果'))
    expect(container.querySelector('[aria-label="批量操作结果"]')).toBeNull()
    expect(writes()).toHaveLength(keys.length)
  })

  it('keeps the previous receipt and selected failures when another restore confirmation is cancelled', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/restore')
      ? response({ error: { code: 'AccessDenied', message: 'still denied' } }, 403)
      : response(String(input).includes('/files?') ? { objects: [object('denied.txt')], has_more: false } : { prefix: '', items: [] }))
    const container = await enterRecycle(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await click(checkbox(container))
    await click(button(container, '恢复所选'))
    const receipt = container.querySelector('[aria-label="批量操作结果"]')?.innerHTML
    vi.mocked(window.confirm).mockReturnValue(false)
    await click(button(container, '恢复所选'))
    expect(fetcher.mock.calls.filter(([input]) => String(input).endsWith('/restore'))).toHaveLength(1)
    expect(container.querySelector('[aria-label="批量操作结果"]')?.innerHTML).toBe(receipt)
    expect(checkbox(container, '选择 denied.txt').checked).toBe(true)
  })

  it('does not submit or clear the selected loaded objects while a continuation page is pending', async () => {
    const next = deferred<Response>()
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.searchParams.has('marker')) return next.promise
      return response(url.pathname === '/v1/files'
        ? { objects: url.searchParams.has('deleted') ? [object('first.txt')] : [], has_more: true, next_marker: 'literal+%2F?# cursor' }
        : { prefix: '', items: [] })
    })
    const container = await enterRecycle(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await click(checkbox(container))
    await click(button(container, '加载更多'))
    expect(button(container, '恢复所选').disabled).toBe(true)
    expect(button(container, '取消选择').disabled).toBe(true)
    await click(button(container, '恢复所选'))
    expect(window.confirm).not.toHaveBeenCalled()
    expect(fetcher.mock.calls.some(([input]) => String(input).endsWith('/restore'))).toBe(false)
    await act(async () => { next.resolve(response({ objects: [object('second.txt')], has_more: false })); await next.promise })
    await settle()
    expect(button(container, '恢复所选').disabled).toBe(false)
    expect(checkbox(container, '选择 first.txt').checked).toBe(true)
    expect(checkbox(container, '选择 second.txt').checked).toBe(false)
    expect([...container.querySelectorAll('.batch-selected-keys code')].map((item) => item.textContent)).toEqual(['first.txt'])
  })
})
