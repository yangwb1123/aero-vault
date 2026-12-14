import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ObjectVersion } from '../../api/objects'
import { VaultClient } from '../../api/vault'
import { VersionComparePanel } from './VersionComparePanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const objectKey = ' docs/100%2F +?# 中文.txt '
const versions: ObjectVersion[] = [' v/old%2F+?# 中文 ', 'v/new', 'v/third'].map((version_id, index) => ({
  version_id, size: index + 20, etag: `etag-${index}`, content_type: 'text/plain', updated_at: '2026-11-16T10:00:00Z',
}))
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

function content(value: string): Response {
  return new Response(value, { status: 206, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
function deferred() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((accept) => { resolve = accept })
  return { promise, resolve }
}
function render(client: VaultClient, key = objectKey, records = versions, start = vi.fn()): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<VersionComparePanel client={client} objectKey={key} versions={records} onCompareStart={start} />))
  return mounted.container
}
function select(container: HTMLElement, side: '左侧版本' | '右侧版本'): HTMLSelectElement {
  const found = container.querySelector<HTMLSelectElement>(`select[aria-label="${side}"]`)
  if (!found) throw new Error(`missing ${side}`)
  return found
}
function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((node) => node.textContent?.trim() === label)
  if (!found) throw new Error(`missing ${label}`)
  return found
}
async function choose(container: HTMLElement, side: '左侧版本' | '右侧版本', id: string): Promise<void> {
  await act(async () => {
    select(container, side).value = id
    select(container, side).dispatchEvent(new Event('change', { bubbles: true }))
  })
}
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => target.click())
  await settle()
}
async function start(container: HTMLElement, rightID = versions[1].version_id): Promise<void> {
  await choose(container, '左侧版本', versions[0].version_id)
  await choose(container, '右侧版本', rightID)
  await click(button(container, '并排查看'))
}

describe('explicit dual-version comparison', () => {
  it('does not prefetch, requires distinct selections, and pins two exact authenticated Range requests', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => content('<script>preview text</script>'))
    const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)
    const onStart = vi.fn()
    const container = render(client, objectKey, versions, onStart)
    expect(select(container, '左侧版本').value).toBe('')
    expect(select(container, '右侧版本').value).toBe('')
    expect(button(container, '并排查看').disabled).toBe(true)
    await choose(container, '左侧版本', versions[0].version_id)
    await choose(container, '右侧版本', versions[0].version_id)
    expect(button(container, '并排查看').disabled).toBe(true)
    await choose(container, '右侧版本', versions[1].version_id)
    expect(fetcher).not.toHaveBeenCalled()
    await click(button(container, '并排查看'))
    expect(fetcher).toHaveBeenCalledTimes(2)
    const encodedKey = objectKey.split('/').map(encodeURIComponent).join('/')
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual(versions.slice(0, 2).map((version) =>
      `/v1/files/${encodedKey}?${new URLSearchParams({ representation: 'content', version: version.version_id })}`))
    for (const [, init] of fetcher.mock.calls) {
      expect(init?.headers).toMatchObject({ Range: 'bytes=0-4095', Authorization: 'Bearer token' })
      expect(init?.signal).toBeInstanceOf(AbortSignal)
    }
    expect(container.querySelectorAll('.object-preview-text')).toHaveLength(2)
    expect(container.querySelector('script')).toBeNull()
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(button(container, '并排查看').disabled).toBe(true)
    await click(button(container, '并排查看'))
    expect(fetcher).toHaveBeenCalledTimes(2)
    await click(button(container, '关闭并排查看'))
    expect(container.querySelector('[aria-label="双版本并排查看结果"]')).toBeNull()
    expect(select(container, '左侧版本').value).toBe(versions[0].version_id)
    await click(button(container, '并排查看'))
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('preserves both same-tick selection changes without reading until the explicit start', async () => {
    const fetcher = vi.fn(async () => content('chosen pair'))
    const container = render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await act(async () => {
      const left = select(container, '左侧版本')
      const right = select(container, '右侧版本')
      left.value = versions[0].version_id
      left.dispatchEvent(new Event('change', { bubbles: true }))
      right.value = versions[1].version_id
      right.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(select(container, '左侧版本').value).toBe(versions[0].version_id)
    expect(select(container, '右侧版本').value).toBe(versions[1].version_id)
    expect(fetcher).not.toHaveBeenCalled()
    expect(button(container, '并排查看').disabled).toBe(false)
    await click(button(container, '并排查看'))
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('only offers unique content versions while retaining soft-deleted and locked read candidates', () => {
    const fetcher = vi.fn(async () => content('unused'))
    const records = [versions[0], { ...versions[1], deleted_at: '2026-11-15T00:00:00Z' },
      { ...versions[2], locked_until: '2036-01-01T00:00:00Z' },
      { ...versions[0], version_id: 'marker', is_delete_marker: true },
      { ...versions[0], version_id: '' }, { ...versions[0], version_id: 'duplicate' },
      { ...versions[0], version_id: 'duplicate', is_delete_marker: true }]
    const container = render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch), objectKey, records)
    expect([...select(container, '左侧版本').options].map((option) => option.value)).toEqual(['', ...versions.map((version) => version.version_id)])
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('unmounts both previews immediately on selection changes and ignores responses from the discarded pair', async () => {
    const left = deferred()
    const right = deferred()
    const signals: AbortSignal[] = []
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal as AbortSignal)
      if (signals.length <= 2) return signals.length === 1 ? left.promise : right.promise
      return content('new pair text')
    })
    const container = render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await start(container)
    await choose(container, '右侧版本', versions[2].version_id)
    expect(container.querySelector('[aria-label="双版本并排查看结果"]')).toBeNull()
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await act(async () => { left.resolve(content('stale left')); right.resolve(content('stale right')); await Promise.all([left.promise, right.promise]) })
    await settle()
    expect(container.textContent).not.toContain('stale')
    await click(button(container, '并排查看'))
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(container.querySelectorAll('.object-preview-text')).toHaveLength(2)
    expect(container.textContent).toContain('new pair text')
  })

  it('keeps the successful side visible when the other version is forbidden and retries only that side', async () => {
    let leftReads = 0
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const id = new URL(String(input), 'http://localhost').searchParams.get('version')
      if (id === versions[0].version_id && ++leftReads === 1) return new Response(JSON.stringify({ error: { message: 'left forbidden' } }), { status: 403 })
      return content(id === versions[0].version_id ? 'retried left' : 'stable right')
    })
    const container = render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await start(container)
    const left = container.querySelector<HTMLElement>('[aria-label="左侧版本内容"]')!
    const right = container.querySelector<HTMLElement>('[aria-label="右侧版本内容"]')!
    expect(left.textContent).toContain('left forbidden')
    expect(right.querySelector('pre')?.textContent).toBe('stable right')
    await click(button(left, '重试'))
    expect(left.querySelector('pre')?.textContent).toBe('retried left')
    expect(right.querySelector('pre')?.textContent).toBe('stable right')
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls.every(([url]) => new URL(String(url), 'http://localhost').searchParams.has('version'))).toBe(true)
  })

  it('aborts both pending previews on close and retains choices without redisplaying late results', async () => {
    const left = deferred()
    const right = deferred()
    const signals: AbortSignal[] = []
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal as AbortSignal)
      return signals.length === 1 ? left.promise : right.promise
    })
    const container = render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await start(container)
    await click(button(container, '关闭并排查看'))
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    expect(select(container, '左侧版本').value).toBe(versions[0].version_id)
    expect(select(container, '右侧版本').value).toBe(versions[1].version_id)
    expect(button(container, '并排查看').disabled).toBe(false)
    await act(async () => { left.resolve(content('closed left')); right.resolve(content('closed right')); await Promise.all([left.promise, right.promise]) })
    await settle()
    expect(container.querySelector('[aria-label="双版本并排查看结果"]')).toBeNull()
    expect(container.textContent).not.toContain('closed left')
    expect(container.textContent).not.toContain('closed right')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('removes a now-ineligible pair and does not resurrect it when the IDs later reappear', async () => {
    const pending = deferred()
    const signals: AbortSignal[] = []
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => { signals.push(init?.signal as AbortSignal); return pending.promise })
    const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)
    const container = render(client)
    await start(container)
    render(client, objectKey, [versions[0], { ...versions[1], is_delete_marker: true }, versions[2]])
    expect(container.querySelector('[aria-label="双版本并排查看结果"]')).toBeNull()
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    render(client)
    expect(select(container, '右侧版本').value).toBe('')
    expect(container.querySelector('[aria-label="双版本并排查看结果"]')).toBeNull()
    await act(async () => { pending.resolve(content('old invalid content')); await pending.promise })
    await settle()
    expect(container.textContent).not.toContain('old invalid content')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it.each(['key', 'client'])('clears choices and isolates pending A to B to A results on %s changes', async (change) => {
    const left = deferred()
    const right = deferred()
    const signals: AbortSignal[] = []
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal as AbortSignal)
      return signals.length === 1 ? left.promise : right.promise
    })
    const client = new VaultClient('/v1', () => 'old-token', fetcher as typeof fetch)
    const nextFetch = vi.fn(async () => content('new identity'))
    const other = new VaultClient('/v1', () => 'new-token', nextFetch as typeof fetch)
    const container = render(client)
    await start(container)
    render(change === 'client' ? other : client, change === 'key' ? 'other.txt' : objectKey)
    render(client)
    expect(select(container, '左侧版本').value).toBe('')
    expect(select(container, '右侧版本').value).toBe('')
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    await act(async () => { left.resolve(content('old left')); right.resolve(content('old right')); await Promise.all([left.promise, right.promise]) })
    await settle()
    expect(container.querySelector('[aria-label="双版本并排查看结果"]')).toBeNull()
    expect(container.textContent).not.toContain('old left')
    expect(nextFetch).not.toHaveBeenCalled()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
