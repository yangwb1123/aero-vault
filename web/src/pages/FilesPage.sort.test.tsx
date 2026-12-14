import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultClient, type VaultObject } from '../api/vault'
import type { FileLocation } from './files/fileLocation'
import type { FileSortMode } from './files/fileSort'
import { FilesPage } from './FilesPage'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined
const rootLocation: FileLocation = { path: '', view: 'all', deleted: false }
const marker = ' opaque%2F+?# cursor '

function object(key: string, size: number): VaultObject {
  return { bucket: 'default', key, size, etag: 'etag', backend: 'local',
    created_at: '2026-11-16T10:00:00Z', updated_at: '2026-11-16T10:00:00Z' }
}

function fixture() {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    const prefix = url.searchParams.get('prefix') ?? ''
    const next = url.searchParams.has('marker')
    const body = url.pathname === '/v1/files' ? {
      objects: next ? [object(`${prefix}a.txt`, 50), object(`${prefix}c.txt`, 20)]
        : [object(`${prefix}z.txt`, 30), object(`${prefix}b.txt`, 20)],
      has_more: true, next_marker: next ? 'second cursor' : marker,
    } : { prefix: '', items: [] }
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
  })
  return { client: new VaultClient('/v1', () => 'token', fetcher as typeof fetch), fetcher }
}

function render(client: VaultClient, location = rootLocation): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<FilesPage client={client} location={location} onOpenObject={() => undefined} />))
  return mounted.container
}

function control(container: HTMLElement): HTMLSelectElement {
  const found = container.querySelector<HTMLSelectElement>('select[aria-label="已加载文件排序"]')
  if (!found) throw new Error('missing sort control')
  return found
}

function order(container: HTMLElement): Array<string | null> {
  return [...container.querySelectorAll('tbody tr strong')].map((node) => node.textContent)
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!found) throw new Error(`missing ${label}`)
  return found
}

function checkbox(container: HTMLElement, key: string): HTMLInputElement {
  const found = [...container.querySelectorAll<HTMLInputElement>('input')].find((item) => item.getAttribute('aria-label') === `选择 ${key}`)
  if (!found) throw new Error(`missing checkbox ${key}`)
  return found
}

async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}

async function sort(container: HTMLElement, mode: FileSortMode): Promise<void> {
  await act(async () => {
    control(container).value = mode
    control(container).dispatchEvent(new Event('change', { bubbles: true }))
  })
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => element.click())
  await settle()
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

describe('file workbench loaded sorting scope', () => {
  it('sorts without requests, preserves selection, and reorders the merged next page using the untouched cursor', async () => {
    const { client, fetcher } = fixture()
    const container = render(client)
    await settle()
    expect(order(container)).toEqual(['z.txt', 'b.txt'])
    await click(checkbox(container, 'z.txt'))
    const reads = fetcher.mock.calls.length
    await sort(container, 'key-asc')
    expect(order(container)).toEqual(['b.txt', 'z.txt'])
    expect(checkbox(container, 'z.txt').checked).toBe(true)
    expect(fetcher.mock.calls).toHaveLength(reads)
    await sort(container, 'size-desc')
    await click(button(container, '加载更多'))
    expect(order(container)).toEqual(['a.txt', 'z.txt', 'b.txt', 'c.txt'])
    expect(checkbox(container, 'z.txt').checked).toBe(true)
    expect(checkbox(container, 'a.txt').checked).toBe(false)
    const continuation = fetcher.mock.calls.map(([request]) => new URL(String(request), 'http://localhost'))
      .filter((url) => url.searchParams.has('marker'))
    expect(continuation).toHaveLength(1)
    expect(continuation[0].searchParams.get('marker')).toBe(marker)
    expect(container.textContent).toContain('已加载 4 个匹配文件（仍有页面未加载）')
    await sort(container, 'server')
    expect(order(container)).toEqual(['z.txt', 'b.txt', 'a.txt', 'c.txt'])
    expect(fetcher.mock.calls).toHaveLength(reads + 1)
  })

  it('preserves the mode across same-scope refresh even when the loading state unmounts the table', async () => {
    const { client, fetcher } = fixture()
    const container = render(client)
    await settle()
    await sort(container, 'key-asc')
    const previousControl = control(container)
    const reads = fetcher.mock.calls.length
    await click(button(container, '刷新列表'))
    expect(fetcher.mock.calls.length).toBeGreaterThan(reads)
    expect(control(container)).not.toBe(previousControl)
    expect(control(container).value).toBe('key-asc')
    expect(order(container)).toEqual(['b.txt', 'z.txt'])
  })

  it.each([
    { ...rootLocation, path: 'docs/' },
    { ...rootLocation, view: 'mine' as const },
    { ...rootLocation, deleted: true },
  ])('resets to server order when browsing scope changes and remains reset on return: %j', async (next) => {
    const { client } = fixture()
    const container = render(client)
    await settle()
    await sort(container, 'key-asc')
    render(client, next)
    await settle()
    expect(control(container).value).toBe('server')
    expect(order(container)).toEqual([`${next.path}z.txt`, `${next.path}b.txt`])
    await sort(container, 'key-asc')
    render(client)
    await settle()
    expect(control(container).value).toBe('server')
    expect(order(container)).toEqual(['z.txt', 'b.txt'])
  })

  it('does not carry a sorting preference into another client or back into a previous client', async () => {
    const previous = fixture()
    const next = fixture()
    const container = render(previous.client)
    await settle()
    await sort(container, 'key-asc')
    render(next.client)
    await settle()
    expect(control(container).value).toBe('server')
    expect(order(container)).toEqual(['z.txt', 'b.txt'])
    await sort(container, 'size-asc')
    render(previous.client)
    await settle()
    expect(control(container).value).toBe('server')
    expect(order(container)).toEqual(['z.txt', 'b.txt'])
  })
})
