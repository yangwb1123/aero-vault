import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultClient } from '../../api/vault'
import { PreviewPanel } from './PreviewPanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const originalText = Object.getOwnPropertyDescriptor(Blob.prototype, 'text')
let mounted: { container: HTMLDivElement; root: Root } | undefined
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
async function settle() {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}
async function render(element: React.ReactNode): Promise<HTMLDivElement> {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  await act(async () => mounted?.root.render(element))
  await settle()
  return mounted.container
}
function query(root: ParentNode): HTMLInputElement {
  const input = root.querySelector<HTMLInputElement>('input[aria-label="在已加载预览中查找"]')
  if (!input) throw new Error('missing local preview query')
  return input
}
async function type(root: ParentNode, value: string) {
  await act(async () => {
    const field = query(root)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function click(root: ParentNode, label: string) {
  const button = [...root.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!button) throw new Error(`missing ${label}`)
  await act(async () => button.click())
}

describe('local text lookup through real preview reads', () => {
  it('preserves exact authenticated pins and text while local query, navigation and clear make no requests', async () => {
    const source = 'one [.*+]\n<script>window.previewFindInjected=true</script>\n😀 [.*+] two'
    const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => content(source))
    const client = new VaultClient('/v1', () => 'fixture-token', fetcher as typeof fetch)
    const key = ' 资料/%2F +?#/file.txt '
    const version = ' v/1+%?# '
    const container = await render(<PreviewPanel client={client} objectKey={key} versionID={version} />)
    expect(fetcher).toHaveBeenCalledTimes(1)
    const url = new URL(String(fetcher.mock.calls[0][0]), 'http://localhost')
    expect(url.pathname).toBe(`/v1/files/${key.split('/').map(encodeURIComponent).join('/')}`)
    expect(url.searchParams.get('version')).toBe(version)
    const headers = new Headers(fetcher.mock.calls[0][1]?.headers)
    expect((fetcher.mock.calls[0][1]?.headers as Record<string, string>).Range).toBe('bytes=0-4095')
    expect(headers.get('Authorization')).toBe('Bearer fixture-token')
    await type(container, '[.*+]')
    expect(container.querySelectorAll('mark[data-preview-match]')).toHaveLength(2)
    expect(container.querySelector('pre.object-preview-text')?.textContent).toBe(source)
    expect(container.querySelector('script')).toBeNull()
    const first = container.querySelector('mark[data-active="true"]')
    await click(container, '下一处')
    expect(container.querySelector('mark[data-active="true"]')).not.toBe(first)
    await click(container, '清空查找')
    expect(query(container).value).toBe('')
    expect(container.querySelectorAll('mark')).toHaveLength(0)
    expect(container.querySelector('pre.object-preview-text')?.textContent).toBe(source)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('clears lookup across current/history/client changes and ignores a cancelled old version response on A to B to A', async () => {
    const old = deferred()
    const signals: AbortSignal[] = []
    const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal as AbortSignal)
      return fetcher.mock.calls.length === 2 ? old.promise : Promise.resolve(content('same needle text'))
    })
    const client = new VaultClient('/v1', () => 'first-token', fetcher as typeof fetch)
    const container = await render(<PreviewPanel client={client} objectKey="a.txt" />)
    await type(container, 'needle')
    await render(<PreviewPanel client={client} objectKey="a.txt" versionID="v1" />)
    expect(container.querySelector('.text-preview')).toBeNull()
    await render(<PreviewPanel client={client} objectKey="a.txt" />)
    expect(signals[1].aborted).toBe(true)
    expect(query(container).value).toBe('')
    await type(container, 'same')
    await act(async () => { old.resolve(content('old version body')); await old.promise })
    await settle()
    expect(query(container).value).toBe('same')
    expect(container.querySelector('pre')?.textContent).toBe('same needle text')
    const otherFetch = vi.fn(async () => content('same needle text'))
    const other = new VaultClient('/v1', () => 'second-token', otherFetch as typeof fetch)
    await render(<PreviewPanel client={other} objectKey="a.txt" />)
    expect(query(container).value).toBe('')
    await type(container, 'needle')
    await render(<PreviewPanel client={other} objectKey="b.txt" />)
    expect(query(container).value).toBe('')
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(otherFetch).toHaveBeenCalledTimes(2)
  })

  it('keeps simultaneous pinned previews independent and resets only the side with a new body', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const version = new URL(String(input), 'http://localhost').searchParams.get('version')
      return content(version === 'v2' ? 'right needle right' : 'left needle left')
    })
    const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)
    const pair = (left: string) => <div>
      <section aria-label="left"><PreviewPanel client={client} objectKey="both.txt" versionID={left} /></section>
      <section aria-label="right"><PreviewPanel client={client} objectKey="both.txt" versionID="v2" /></section>
    </div>
    const container = await render(pair('v1'))
    const left = container.querySelector('[aria-label="left"]')!
    const right = container.querySelector('[aria-label="right"]')!
    await type(left, 'left')
    await type(right, 'right')
    await click(left, '下一处')
    expect(right.querySelectorAll('mark')).toHaveLength(2)
    expect(query(right).value).toBe('right')
    expect(fetcher).toHaveBeenCalledTimes(2)
    await render(pair('v3'))
    expect(query(left).value).toBe('')
    expect(query(right).value).toBe('right')
    expect(right.querySelectorAll('mark')).toHaveLength(2)
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls.map(([url]) => new URL(String(url), 'http://localhost').searchParams.get('version'))).toEqual(['v1', 'v2', 'v3'])
  })
})
