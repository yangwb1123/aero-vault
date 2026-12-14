import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultClient } from '../../api/vault'
import { downloadBlob } from '../../download'
import { ObjectReadHeader } from './ObjectReadHeader'

const callbacks = vi.hoisted(() => ({ download: [] as Array<() => void> }))
vi.mock('@iris-ui-kit/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@iris-ui-kit/react')>()
  return { ...actual, IrisButton: (props: React.ComponentProps<typeof actual.IrisButton>) => {
    if (props.children === '下载当前文件' && props.onClick) {
      callbacks.download.push(() => props.onClick?.({} as React.MouseEvent<HTMLButtonElement>))
    }
    return <actual.IrisButton {...props} />
  } }
})
vi.mock('../../download', () => ({ downloadBlob: vi.fn(async () => undefined) }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const key = ' docs/资料%2F+?#/ report%20 +?# 中文.bin '
let mounted: { container: HTMLDivElement; root: Root } | undefined

function render(client: VaultClient, objectKey = key, deleted = false, onBack = vi.fn()): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<ObjectReadHeader client={client} objectKey={objectKey} deleted={deleted} onBack={onBack} />))
  return mounted.container
}
function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((node) => node.textContent?.trim() === label)
  if (!found) throw new Error(`missing ${label}`)
  return found
}
function deferred() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((accept) => { resolve = accept })
  return { promise, resolve }
}
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => target.click())
  await settle()
}
function blobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}
beforeEach(() => { callbacks.download = []; vi.mocked(downloadBlob).mockClear() })
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

describe('object detail current download', () => {
  it('does not pre-read and sends one exact current-object request for same-tick duplicate clicks', async () => {
    const pending = deferred()
    const fetcher = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => pending.promise)
    const container = render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    expect(container.querySelector('h1')?.textContent).toBe(key)
    expect(fetcher).not.toHaveBeenCalled()
    const download = button(container, '下载当前文件')
    act(() => { download.click(); download.click() })
    expect(fetcher).toHaveBeenCalledTimes(1)
    const [url, init] = fetcher.mock.calls[0]
    expect(String(url)).toBe(`/v1/files/${key.split('/').map(encodeURIComponent).join('/')}?representation=content`)
    expect(new URL(String(url), 'http://localhost').searchParams.has('version')).toBe(false)
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer token' })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(button(container, '下载当前文件').disabled).toBe(true)
    await act(async () => { pending.resolve(new Response('exact current contents')); await pending.promise })
    await settle()
    expect(downloadBlob).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), ' report%20 +?# 中文.bin ')
    expect(await blobText(vi.mocked(downloadBlob).mock.calls[0][0])).toBe('exact current contents')
    expect(container.textContent).toContain('文件已交给浏览器处理；这不代表已保存到本地')
    expect(button(container, '下载当前文件').disabled).toBe(false)
  })

  it('shows failures without navigation or automatic retries and permits an explicit fresh request', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => fetcher.mock.calls.length === 1
      ? new Response(JSON.stringify({ error: { code: 'Denied', message: 'current forbidden' } }), { status: 403 })
      : new Response('retried current contents'))
    const onBack = vi.fn()
    const container = render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch), key, false, onBack)
    await click(button(container, '下载当前文件'))
    expect(container.textContent).toContain('current forbidden')
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(onBack).not.toHaveBeenCalled()
    await click(button(container, '下载当前文件'))
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(downloadBlob).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain('current forbidden')
  })

  it('cancels preparation and drops a success resolved after abort instead of delivering bytes', async () => {
    const pending = deferred()
    const fetcher = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => pending.promise)
    const container = render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    await click(button(container, '下载当前文件'))
    const signal = fetcher.mock.calls[0][1]?.signal
    await click(button(container, '取消下载准备'))
    expect(signal?.aborted).toBe(true)
    expect(button(container, '取消下载准备').disabled).toBe(true)
    expect(button(container, '下载当前文件').disabled).toBe(true)
    await act(async () => { pending.resolve(new Response('cancelled bytes')); await pending.promise })
    await settle()
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(container.textContent).toContain('下载准备已取消，未交给浏览器')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(button(container, '下载当前文件').disabled).toBe(false)
  })

  it.each(['key', 'client', 'deleted'])('fences retained callbacks and old completions across %s A to B to A transitions', async (change) => {
    const old = deferred()
    const next = deferred()
    const fetcher = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => fetcher.mock.calls.length === 1 ? old.promise : next.promise)
    const client = new VaultClient('/v1', () => 'old-token', fetcher as typeof fetch)
    const otherFetch = vi.fn(async () => new Response('other client'))
    const other = new VaultClient('/v1', () => 'other-token', otherFetch as typeof fetch)
    const container = render(client)
    const retained = callbacks.download.at(-1)!
    await click(button(container, '下载当前文件'))
    const oldSignal = fetcher.mock.calls[0][1]?.signal
    render(change === 'client' ? other : client, change === 'key' ? 'other.txt' : key, change === 'deleted')
    render(client)
    expect(oldSignal?.aborted).toBe(true)
    act(() => retained())
    expect(fetcher).toHaveBeenCalledTimes(1)
    await click(button(container, '下载当前文件'))
    expect(fetcher).toHaveBeenCalledTimes(2)
    await act(async () => { old.resolve(new Response('old bytes')); await old.promise })
    await settle()
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(button(container, '下载当前文件').disabled).toBe(true)
    expect(container.textContent).toContain('正在准备下载')
    await act(async () => { next.resolve(new Response('new bytes')); await next.promise })
    await settle()
    expect(downloadBlob).toHaveBeenCalledTimes(1)
    expect(await blobText(vi.mocked(downloadBlob).mock.calls[0][0])).toBe('new bytes')
    expect(otherFetch).not.toHaveBeenCalled()
  })

  it('does not expose a current download for deleted objects and leaves copy and Back available', async () => {
    const fetcher = vi.fn(async () => new Response('unused'))
    const back = vi.fn()
    const container = render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch), key, true, back)
    expect([...container.querySelectorAll('button')].some((node) => node.textContent?.trim() === '下载当前文件')).toBe(false)
    expect(button(container, '复制 Key').disabled).toBe(false)
    await click(button(container, '返回文件'))
    expect(back).toHaveBeenCalledTimes(1)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('invalidates retained callbacks after unmount and aborts a pending download', async () => {
    const pending = deferred()
    const fetcher = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => pending.promise)
    const container = render(new VaultClient('/v1', () => 'token', fetcher as typeof fetch))
    const retained = callbacks.download.at(-1)!
    await click(button(container, '下载当前文件'))
    act(() => mounted?.root.render(null))
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
    act(() => retained())
    expect(fetcher).toHaveBeenCalledTimes(1)
    await act(async () => { pending.resolve(new Response('unmounted bytes')); await pending.promise })
    await settle()
    expect(downloadBlob).not.toHaveBeenCalled()
  })
})
