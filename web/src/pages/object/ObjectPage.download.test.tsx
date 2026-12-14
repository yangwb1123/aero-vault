import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultClient } from '../../api/vault'
import { downloadBlob } from '../../download'
import { ObjectPage } from './ObjectPage'

vi.mock('../../download', () => ({ downloadBlob: vi.fn(async () => undefined) }))
vi.mock('./PreviewPanel', () => ({ PreviewPanel: () => <p>内容预览区域</p> }))
vi.mock('./GovernancePanel', () => ({ GovernancePanel: () => null }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const key = ' docs/资料%2F+?#/ report%20 +?# 中文.bin '
let mounted: { container: HTMLDivElement; root: Root } | undefined

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
}
function fixture(content: () => Promise<Response> = async () => new Response('current bytes')) {
  const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname.endsWith('/tags')) return json({ tags: { owner: 'alice' } })
    if (url.pathname.endsWith('/metadata')) return json({ source: 'original' })
    if (url.pathname.endsWith('/versions')) return json({ versions: [
      { version_id: 'v/1', size: 13, etag: 'old-etag', updated_at: '2026-11-16T10:00:00Z' },
    ] })
    return content()
  })
  return { client: new VaultClient('/v1', () => 'token', fetcher as typeof fetch), fetcher }
}
async function render(client: VaultClient, deleted = false, onBack = vi.fn()): Promise<HTMLElement> {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  await act(async () => mounted?.root.render(<ObjectPage client={client} objectKey={key} deleted={deleted}
    onBack={onBack} onRestored={() => undefined} />))
  return mounted.container
}
function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((node) => node.textContent?.trim() === label)
  if (!found) throw new Error(`missing ${label}`)
  return found
}
async function click(container: HTMLElement, label: string): Promise<void> {
  await act(async () => button(container, label).click())
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)) })
}
async function edit(container: HTMLElement, label: string, value: string): Promise<void> {
  const input = container.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function activeTab(container: HTMLElement): string | null | undefined {
  return container.querySelector('[role="tab"][aria-selected="true"]')?.textContent
}
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.mocked(downloadBlob).mockClear()
  vi.restoreAllMocks()
})

describe('object detail header workflow', () => {
  it('downloads directly from a dirty metadata tab without confirming, navigating or replacing either draft', async () => {
    const { client, fetcher } = fixture()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const back = vi.fn()
    const container = await render(client, false, back)
    expect(fetcher).not.toHaveBeenCalled()
    await click(container, '标签与元数据')
    await edit(container, '标签值 1', ' unsaved tag 🔐 ')
    await edit(container, '元数据值 1', ' unsaved metadata +%2F ')
    const editor = container.querySelector('[aria-label="标签编辑器"]')
    const reads = fetcher.mock.calls.length
    await click(container, '下载当前文件')
    expect(confirm).not.toHaveBeenCalled()
    expect(back).not.toHaveBeenCalled()
    expect(activeTab(container)).toBe('标签与元数据')
    expect(container.querySelector('[aria-label="标签编辑器"]')).toBe(editor)
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="标签值 1"]')?.value).toBe(' unsaved tag 🔐 ')
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="元数据值 1"]')?.value).toBe(' unsaved metadata +%2F ')
    expect(fetcher.mock.calls).toHaveLength(reads + 1)
    expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true)
    expect(downloadBlob).toHaveBeenCalledTimes(1)
    await click(container, '返回文件')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0][0]).toContain('有尚未保存的修改')
    expect(back).not.toHaveBeenCalled()
    expect(activeTab(container)).toBe('标签与元数据')
  })

  it('keeps the same download request alive across clean tab switches and reports its completion in the new tab', async () => {
    let resolve!: (response: Response) => void
    const pending = new Promise<Response>((accept) => { resolve = accept })
    const { client, fetcher } = fixture(() => pending)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const container = await render(client)
    await click(container, '下载当前文件')
    const request = fetcher.mock.calls.find(([input]) => String(input).includes('representation=content'))!
    await click(container, '对象版本')
    expect(activeTab(container)).toBe('对象版本')
    expect(request[1]?.signal?.aborted).toBe(false)
    expect(button(container, '下载当前文件').disabled).toBe(true)
    expect(container.textContent).toContain('正在准备下载')
    await act(async () => { resolve(new Response('cross-tab current contents')); await pending })
    expect(downloadBlob).toHaveBeenCalledTimes(1)
    expect(activeTab(container)).toBe('对象版本')
    expect(container.textContent).toContain('文件已交给浏览器处理')
    expect(confirm).not.toHaveBeenCalled()
    expect(fetcher.mock.calls.filter(([input]) => String(input).includes('representation=content'))).toHaveLength(1)
  })

  it('omits the current-object download in recycle mode while retaining explicit fixed-version downloads', async () => {
    const { client, fetcher } = fixture(async () => new Response('historical contents'))
    const container = await render(client, true)
    expect([...container.querySelectorAll('button')].some((node) => node.textContent?.trim() === '下载当前文件')).toBe(false)
    expect(button(container, '复制 Key').disabled).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
    await click(container, '对象版本')
    const row = container.querySelector<HTMLElement>('tbody tr')!
    await click(row, '下载')
    const contentReads = fetcher.mock.calls.filter(([input]) => String(input).includes('representation=content'))
    expect(contentReads).toHaveLength(1)
    const url = new URL(String(contentReads[0][0]), 'http://localhost')
    expect(url.searchParams.get('version')).toBe('v/1')
    expect(String(contentReads[0][0])).toContain(key.split('/').map(encodeURIComponent).join('/'))
    expect(downloadBlob).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), ' report%20 +?# 中文.bin -v_1')
  })
})
