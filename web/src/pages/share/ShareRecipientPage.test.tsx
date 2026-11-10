import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadBlob } from '../../download'
import { ShareRecipientPage } from './ShareRecipientPage'

vi.mock('../../download', async (original) => ({
  ...await original<typeof import('../../download')>(),
  downloadBlob: vi.fn(async () => undefined),
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
let mounted: { root: Root; container: HTMLDivElement } | undefined
let previewTextRead: Promise<void>

beforeEach(() => {
  const finished = deferred<void>()
  previewTextRead = finished.promise
  // jsdom's Blob lacks the browser-standard text() method.
  vi.stubGlobal('Blob', class extends Blob {
    text(): Promise<string> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => { resolve(String(reader.result)); finished.resolve() }
        reader.onerror = () => reject(reader.error)
        reader.readAsText(this)
      })
    }
  })
})
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

async function render(token = 'first_token'): Promise<HTMLDivElement> {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  await act(async () => { mounted?.root.render(<React.StrictMode><ShareRecipientPage token={token} /></React.StrictMode>) })
  return mounted.container
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === label)
  if (!found) throw new Error(`missing button: ${label}`)
  return found
}

async function click(container: HTMLElement, label: string): Promise<void> {
  await act(async () => { button(container, label).click() })
}

async function password(container: HTMLElement, value: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="访问密码"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function mode(container: HTMLElement, value: 'preview' | 'download'): Promise<void> {
  const select = container.querySelector<HTMLSelectElement>('select[aria-label="访问方式"]')!
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

function head(type = 'text/plain', size = '4'): Response {
  return new Response(null, { headers: { 'Content-Type': type, 'Content-Length': size } })
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((accept) => { resolve = accept })
  return { promise, resolve }
}

describe('share recipient explicit requests', () => {
  it('does not fetch on mount or password entry and displays HTML only as text after explicit HEAD then GET', async () => {
    const markup = '<h1>Shared text</h1><script>window.shared = true</script>'
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(head('text/html', String(markup.length)))
      .mockResolvedValueOnce(new Response(markup, { headers: { 'Content-Type': 'text/html' } }))
    vi.stubGlobal('fetch', fetcher)
    const container = await render()
    expect(fetcher).not.toHaveBeenCalled()
    await password(container, 'literal +% password')
    expect(fetcher).not.toHaveBeenCalled()

    await click(container, '检查链接')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][1]?.method).toBe('HEAD')
    expect(container.textContent).toContain('链接检查通过')
    expect(container.querySelector('pre')).toBeNull()

    await act(async () => {
      button(container, '打开预览').click()
      await previewTextRead
    })
    expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(['HEAD', 'GET'])
    expect(container.querySelector('pre')?.textContent).toBe(markup)
    expect(container.querySelector('script, iframe, img')).toBeNull()
    for (const [url, init] of fetcher.mock.calls) {
      expect(url).toBe('/share/first_token')
      expect(init?.credentials).toBe('omit')
      const headers = new Headers(init?.headers)
      expect(headers.get('X-Aero-Share-Password')).toBe('literal +% password')
      expect(headers.has('Authorization')).toBe(false)
    }
    expect(downloadBlob).not.toHaveBeenCalled()
  })

  it('requires a fresh inspection after mode or password changes before downloading', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(head()).mockResolvedValueOnce(head())
      .mockResolvedValueOnce(new Response(null, { headers: { 'Content-Disposition': 'attachment; filename="report.txt"' } }))
      .mockResolvedValueOnce(new Response('file bytes', { headers: { 'Content-Disposition': 'attachment; filename="report.txt"' } }))
    vi.stubGlobal('fetch', fetcher)
    const container = await render()
    await click(container, '检查链接')
    await mode(container, 'download')
    expect(container.textContent).not.toContain('链接检查通过')
    expect([...container.querySelectorAll('button')].some((entry) => entry.textContent === '打开预览')).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(1)

    await click(container, '检查链接')
    await password(container, 'new password')
    expect(container.textContent).not.toContain('链接检查通过')
    expect(fetcher).toHaveBeenCalledTimes(2)
    await click(container, '检查链接')
    expect(fetcher.mock.calls[2][0]).toBe('/share/first_token?download=1')
    expect(fetcher.mock.calls[2][1]?.method).toBe('HEAD')
    await click(container, '下载文件')
    expect(fetcher.mock.calls[3][1]?.method).toBe('GET')
    expect(new Headers(fetcher.mock.calls[3][1]?.headers).get('X-Aero-Share-Password')).toBe('new password')
    expect(downloadBlob).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), 'report.txt')
    expect(container.textContent).toContain('文件已交给浏览器处理')
  })

  it.each([
    ['image/svg+xml', '10', '此类型暂不支持在线预览'],
    ['image/png', String(8 * 1024 * 1024 + 1), '图片超过 8 MiB 预览上限'],
  ])('does not GET an unsupported or oversized inspected preview: %s', async (type, size, message) => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(head(type, size))
    vi.stubGlobal('fetch', fetcher)
    const container = await render()
    await click(container, '检查链接')
    expect(container.textContent).toContain(message)
    expect([...container.querySelectorAll('button')].some((entry) => entry.textContent === '打开预览')).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})

describe('share recipient request scope and safe errors', () => {
  it('cancels inspection and ignores a late response instead of enabling a read', async () => {
    const pending = deferred<Response>()
    const fetcher = vi.fn<Fetcher>().mockReturnValue(pending.promise)
    vi.stubGlobal('fetch', fetcher)
    const container = await render()
    await click(container, '检查链接')
    await click(container, '取消准备')
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(button(container, '检查链接').disabled).toBe(true)
    const response = new Response('late body')
    const cancel = vi.spyOn(response.body!, 'cancel')
    await act(async () => { pending.resolve(response); await pending.promise })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain('链接检查通过')
    expect(container.textContent).toContain('已取消本次准备')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('does not hand off a late download body after cancellation', async () => {
    const pending = deferred<Blob>()
    const response = new Response('download bytes')
    vi.spyOn(response, 'blob').mockReturnValue(pending.promise)
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(head()).mockResolvedValueOnce(response)
    vi.stubGlobal('fetch', fetcher)
    const container = await render()
    await mode(container, 'download')
    await click(container, '检查链接')
    await click(container, '下载文件')
    await click(container, '取消准备')
    await act(async () => { pending.resolve(new Blob(['late bytes'])); await pending.promise })
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain('文件已交给浏览器处理')
    expect(container.textContent).toContain('分享次数可能已使用')
  })

  it('clears the password and old request when the token changes, without automatically checking the new token', async () => {
    const pending = deferred<Response>()
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(head()).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(head('application/pdf'))
    vi.stubGlobal('fetch', fetcher)
    const container = await render()
    await password(container, 'old password')
    await click(container, '检查链接')
    await click(container, '打开预览')
    await render('second_token')
    expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(true)
    expect(container.querySelector<HTMLInputElement>('input[aria-label="访问密码"]')?.value).toBe('')
    expect(container.textContent).not.toContain('链接检查通过')
    expect(fetcher).toHaveBeenCalledTimes(2)
    await click(container, '检查链接')
    expect(fetcher.mock.calls[2][0]).toBe('/share/second_token')
    const response = new Response('old secret', { headers: { 'Content-Type': 'text/plain' } })
    const cancel = vi.spyOn(response.body!, 'cancel')
    await act(async () => { pending.resolve(response); await pending.promise })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('application/pdf')
    expect(container.textContent).not.toContain('old secret')
    expect(downloadBlob).not.toHaveBeenCalled()
  })

  it.each([
    [400, '密码或请求无效'], [403, '此访问方式不被允许'], [410, '分享已撤销、到期或达到使用次数上限'],
  ])('uses merged guidance for HEAD %s without an automatic GET or raw diagnostics', async (status, message) => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(new Response('secret backend diagnostics', { status: Number(status) }))
    vi.stubGlobal('fetch', fetcher)
    const container = await render()
    await click(container, '检查链接')
    expect(container.textContent).toContain(String(message))
    expect(container.textContent).not.toContain('secret backend diagnostics')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][1]?.method).toBe('HEAD')
  })

  it('does not request or expose an invalid token', async () => {
    const fetcher = vi.fn<Fetcher>()
    vi.stubGlobal('fetch', fetcher)
    const container = await render('../secret?password=value')
    expect(container.textContent).toContain('分享链接无效')
    expect(container.querySelector('form')).toBeNull()
    expect(container.textContent).not.toContain('../secret')
    expect(fetcher).not.toHaveBeenCalled()
  })
})
