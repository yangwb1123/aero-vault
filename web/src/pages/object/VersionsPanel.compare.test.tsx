import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultClient } from '../../api/vault'
import { VersionsPanel } from './VersionsPanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const versions = ['v/old', 'v/new'].map((version_id) => ({ version_id, size: 20, etag: version_id, updated_at: '2026-11-16T10:00:00Z' }))
let mounted: { container: HTMLDivElement; root: Root } | undefined
const originalText = Object.getOwnPropertyDescriptor(Blob.prototype, 'text')

beforeEach(() => Object.defineProperty(Blob.prototype, 'text', { configurable: true, value: function (this: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(this)
  })
} }))
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  if (originalText) Object.defineProperty(Blob.prototype, 'text', originalText)
  else Reflect.deleteProperty(Blob.prototype, 'text')
  vi.restoreAllMocks()
})

function json(): Response {
  return new Response(JSON.stringify({ versions }), { headers: { 'Content-Type': 'application/json' } })
}
function text(value: string): Response {
  return new Response(value, { status: 206, headers: { 'Content-Type': 'text/plain' } })
}
function deferred() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((accept) => { resolve = accept })
  return { promise, resolve }
}
async function render(client: VaultClient): Promise<HTMLElement> {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  await act(async () => mounted?.root.render(<VersionsPanel client={client} objectKey="docs/a%2F+?# 中文.txt" />))
  return mounted.container
}
function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === label)
  if (!found) throw new Error(`missing ${label}`)
  return found
}
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => target.click())
  await settle()
}
async function choosePair(container: HTMLElement): Promise<void> {
  for (const [side, id] of [['左侧版本', 'v/old'], ['右侧版本', 'v/new']]) {
    const select = container.querySelector<HTMLSelectElement>(`select[aria-label="${side}"]`)!
    await act(async () => { select.value = id; select.dispatchEvent(new Event('change', { bubbles: true })) })
  }
}

describe('version history comparison integration', () => {
  it('leaves the original preview available and closes it when explicit dual preview starts', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/versions') ? json() : text('fixed version text'))
    const container = await render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[aria-label="双版本并排查看结果"]')).toBeNull()
    await choosePair(container)
    expect(fetcher).toHaveBeenCalledTimes(1)
    const firstRow = container.querySelector<HTMLElement>('tbody tr')!
    await click(button(firstRow, '预览'))
    expect(container.querySelectorAll('.object-preview-text')).toHaveLength(1)
    expect(container.textContent).toContain('关闭版本预览')
    await click(button(container, '并排查看'))
    expect(container.textContent).not.toContain('关闭版本预览')
    expect(container.querySelectorAll('.object-preview-text')).toHaveLength(2)
    expect(fetcher).toHaveBeenCalledTimes(4)
    await click(button(container, '关闭并排查看'))
    expect(container.querySelectorAll('.object-preview-text')).toHaveLength(0)
    expect(button(firstRow, '预览').disabled).toBe(false)
    expect(button(firstRow, '下载').disabled).toBe(false)
  })

  it('refresh clears the pair and selections, aborts both reads and ignores their late responses', async () => {
    const left = deferred()
    const right = deferred()
    const signals: AbortSignal[] = []
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/versions')) return json()
      signals.push(init?.signal as AbortSignal)
      return signals.length === 1 ? left.promise : right.promise
    })
    const container = await render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await choosePair(container)
    await click(button(container, '并排查看'))
    await click(button(container, '刷新版本'))
    expect(signals).toHaveLength(2)
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    expect(container.querySelector('[aria-label="双版本并排查看结果"]')).toBeNull()
    expect(container.querySelector<HTMLSelectElement>('[aria-label="左侧版本"]')?.value).toBe('')
    expect(container.querySelector<HTMLSelectElement>('[aria-label="右侧版本"]')?.value).toBe('')
    await act(async () => { left.resolve(text('late left')); right.resolve(text('late right')); await Promise.all([left.promise, right.promise]) })
    await settle()
    expect(container.textContent).not.toContain('late left')
    expect(container.textContent).not.toContain('late right')
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('unmounting version history aborts both reads and prevents detached results from reappearing on return', async () => {
    const pending = deferred()
    const signals: AbortSignal[] = []
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/versions')) return json()
      signals.push(init?.signal as AbortSignal)
      return pending.promise
    })
    const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)
    const container = await render(client)
    await choosePair(container)
    await click(button(container, '并排查看'))
    act(() => mounted?.root.render(<div>另一个详情标签</div>))
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    await act(async () => { pending.resolve(text('closed tab bytes')); await pending.promise })
    await settle()
    await render(client)
    expect(container.querySelector('[aria-label="双版本并排查看结果"]')).toBeNull()
    expect(container.textContent).not.toContain('closed tab bytes')
    expect(container.querySelector<HTMLSelectElement>('[aria-label="左侧版本"]')?.value).toBe('')
    expect(fetcher).toHaveBeenCalledTimes(4)
  })
})
