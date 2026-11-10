import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultClient, type VaultObject } from '../../api/vault'
import { downloadBlob } from '../../download'
import { FileFindPanel } from './FileFindPanel'
import type { FileLocation } from './fileLocation'
import { useFindActions } from './useFindActions'

vi.mock('../../download', () => ({ downloadBlob: vi.fn(async () => undefined) }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const prefix = ' 资料%2F+?#_ '
const key = `${prefix}/nested/ report.txt `
const location: FileLocation = { path: 'original/', view: 'all', deleted: false, find: prefix }
const object: VaultObject = { bucket: 'default', key, size: 1536, content_type: 'text/plain', etag: 'etag', backend: 'local',
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T10:15:30.123Z' }
let mounted: { root: Root; container: HTMLDivElement } | undefined

beforeEach(() => vi.mocked(downloadBlob).mockClear())
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

function json(value: unknown) { return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } }) }
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((accept) => { resolve = accept })
  return { resolve, promise }
}

function fixture(read: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>, token = 'reader-token') {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname === '/v1/files') return json({ objects: [object], has_more: true, next_marker: 'opaque-next' })
    if (url.pathname === '/v1/shares') return json(init?.method === 'POST'
      ? { share: { id: 'created' }, url: '/share/capability' } : { shares: [] })
    return read(input, init)
  })
  return { client: new VaultClient('/v1', () => token, fetcher as typeof fetch), fetcher }
}

function mount(client: VaultClient, initial = location, strict = false) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { root, container }
  const change = vi.fn()
  const open = vi.fn()
  let current = { client, location: initial }
  const render = (next: Partial<typeof current>) => {
    current = { ...current, ...next }
    const panel = <FileFindPanel {...current} change={change} open={open} />
    act(() => root.render(strict ? <React.StrictMode>{panel}</React.StrictMode> : panel))
  }
  render({})
  return { container, render, change, open }
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const matches = [...container.querySelectorAll('button')].filter((candidate) => candidate.textContent?.trim() === label)
  expect(matches, `one ${label} button`).toHaveLength(1)
  return matches[0]
}
async function click(container: HTMLElement, label: string) { await act(async () => button(container, label).click()) }
async function edit(container: HTMLElement, value: string) {
  const input = container.querySelector<HTMLInputElement>('[aria-label="字面 Key 前缀"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('direct actions from exact prefix results', () => {
  it('downloads the literal Key with current credentials and one object request, without paging or refreshing', async () => {
    const read = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('exact file bytes'))
    const { client, fetcher } = fixture(read)
    const { container } = mount(client)
    await click(container, '查找')
    const row = container.querySelector('table[aria-label="前缀查找结果"] tbody tr')!
    expect(row.querySelector('strong')?.textContent).toBe(key)
    expect(row.textContent).toContain('1.5 KiB')
    expect(row.textContent).toContain('文本文件')
    expect(row.querySelector('td[title="1,536 字节"]')).not.toBeNull()
    expect(row.querySelector('time')?.title).toContain('2026-11-01T10:15:30.123Z')
    const count = fetcher.mock.calls.length
    await click(container, '下载')
    expect(fetcher).toHaveBeenCalledTimes(count + 1)
    expect(read).toHaveBeenCalledTimes(1)
    const [input, init] = read.mock.calls[0]
    expect(String(input)).toBe(`/v1/files/${key.split('/').map(encodeURIComponent).join('/')}?representation=content`)
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer reader-token')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(downloadBlob).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), ' report.txt ')
    expect(container.textContent).toContain('这不代表已保存到本地')
    expect(container.textContent).toContain('仍有页面未加载')
  })

  it('opens the shared object panel using the complete literal Key and creates a share through existing APIs', async () => {
    const { client, fetcher } = fixture(async () => { throw new Error('unexpected object read') })
    const { container } = mount(client)
    await click(container, '查找')
    await click(container, '分享')
    const panel = container.querySelector<HTMLElement>('[aria-label="对象分享"]')!
    expect(panel.textContent).toContain(`分享：${key}`)
    const keyInput = panel.querySelector<HTMLInputElement>('input[placeholder="docs/report.pdf"]')!
    expect(keyInput.readOnly).toBe(true)
    expect(keyInput.value).toBe(key)
    await click(container, '创建分享')
    const requests = fetcher.mock.calls.filter(([input]) => new URL(String(input), 'http://localhost').pathname === '/v1/shares')
    expect(requests.length).toBeGreaterThanOrEqual(2)
    for (const [input, init] of requests) {
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer reader-token')
      if (init?.method === 'POST') expect(JSON.parse(String(init.body))).toMatchObject({ bucket: 'default', key })
      else expect(new URL(String(input), 'http://localhost').searchParams.get('key')).toBe(key)
    }
    expect(fetcher.mock.calls.filter(([input]) => String(input).startsWith('/v1/files?'))).toHaveLength(1)
    await click(container, '关闭分享')
    expect(container.querySelector('[aria-label="对象分享"]')).toBeNull()
  })

  it('shows details alone for recycle results and does not read object content or shares', async () => {
    const read = vi.fn(async () => new Response('unexpected'))
    const { client, fetcher } = fixture(read)
    const { container, open } = mount(client, { ...location, deleted: true })
    await click(container, '查找')
    expect([...container.querySelectorAll('button')].some((candidate) => ['下载', '分享'].includes(candidate.textContent?.trim() ?? ''))).toBe(false)
    await click(container, '详情')
    expect(open).toHaveBeenCalledExactlyOnceWith(key, true)
    expect(read).not.toHaveBeenCalled()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})

describe('download result ownership across find scopes', () => {
  it.each(['edit', 'restart', 'view', 'recycle', 'path', 'identity', 'exit'] as const)(
    'cancels and rejects a late download after %s', async (transition) => {
      const pending = deferred<Response>()
      let signal: AbortSignal | undefined
      const { client, fetcher } = fixture(async (_input, init) => { signal = init?.signal as AbortSignal; return pending.promise })
      const { container, render } = mount(client)
      await click(container, '查找')
      await click(container, '下载')
      if (transition === 'edit') await edit(container, 'different')
      if (transition === 'restart') await click(container, '查找')
      if (transition === 'view') await click(container, '我的文件')
      if (transition === 'recycle') await act(async () => container.querySelector<HTMLElement>('[role="switch"]')!.click())
      if (transition === 'path') render({ location: { ...location, path: 'other/' } })
      if (transition === 'identity') render({ client: fixture(async () => new Response('new identity'), 'new-token').client })
      if (transition === 'exit') await click(container, '返回目录浏览')
      expect(signal?.aborted).toBe(true)
      await act(async () => { pending.resolve(new Response('late bytes')); await pending.promise })
      expect(downloadBlob).not.toHaveBeenCalled()
      expect(container.textContent).not.toContain('文件已交给浏览器处理')
      expect(fetcher.mock.calls.filter(([input]) => String(input).includes('representation=content'))).toHaveLength(1)
    },
  )

  it('keeps a restarted download locked against an old response in an A→B→A scope sequence', async () => {
    const old = deferred<Response>()
    const fresh = deferred<Response>()
    const read = vi.fn().mockImplementationOnce(() => old.promise).mockImplementationOnce(() => fresh.promise)
    const { client } = fixture(read)
    const { container, render } = mount(client, location, true)
    await click(container, '查找')
    await click(container, '下载')
    render({ location: { ...location, path: 'other/' } })
    render({ location })
    await click(container, '下载')
    await act(async () => { old.resolve(new Response('old bytes')); await old.promise })
    expect(button(container, '下载').disabled).toBe(true)
    expect(downloadBlob).not.toHaveBeenCalled()
    await act(async () => { fresh.resolve(new Response('new bytes')); await fresh.promise })
    expect(downloadBlob).toHaveBeenCalledTimes(1)
    expect(button(container, '下载').disabled).toBe(false)
  })

  it('aborts on unmount and never hands the late bytes to the browser', async () => {
    const pending = deferred<Response>()
    let signal: AbortSignal | undefined
    const { client } = fixture(async (_input, init) => { signal = init?.signal as AbortSignal; return pending.promise })
    const { container } = mount(client)
    await click(container, '查找')
    await click(container, '下载')
    act(() => mounted?.root.unmount())
    mounted = undefined
    expect(signal?.aborted).toBe(true)
    await act(async () => { pending.resolve(new Response('late')); await pending.promise })
    expect(downloadBlob).not.toHaveBeenCalled()
    container.remove()
  })
})

describe('share result ownership across find scopes', () => {
  it.each(['edit', 'restart', 'view', 'recycle', 'path', 'identity', 'exit', 'details'] as const)(
    'closes sharing and drops its late list after %s', async (transition) => {
      const pending = deferred<Response>()
      const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).startsWith('/v1/files?')
        ? json({ objects: [object], has_more: false }) : pending.promise)
      const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)
      const { container, render } = mount(client)
      await click(container, '查找')
      await click(container, '分享')
      expect(container.querySelector('[aria-label="对象分享"]')).not.toBeNull()
      if (transition === 'edit') await edit(container, 'different')
      if (transition === 'restart') await click(container, '查找')
      if (transition === 'view') await click(container, '我的文件')
      if (transition === 'recycle') await act(async () => container.querySelector<HTMLElement>('[role="switch"]')!.click())
      if (transition === 'path') render({ location: { ...location, path: 'other/' } })
      if (transition === 'identity') render({ client: fixture(async () => new Response('new'), 'new-token').client })
      if (transition === 'exit') await click(container, '返回目录浏览')
      if (transition === 'details') await click(container, '详情')
      expect(container.querySelector('[aria-label="对象分享"]')).toBeNull()
      await act(async () => { pending.resolve(json({ shares: [{ id: 'stale-share', key, name: 'Stale secret link' }] })); await pending.promise })
      expect(container.textContent).not.toContain('Stale secret link')
      expect([...container.querySelectorAll('button')].some((candidate) => candidate.textContent === '撤销')).toBe(false)
    },
  )
})

function actionFixture(initialClient: VaultClient, initialLocation = location) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { root, container }
  let actions: ReturnType<typeof useFindActions> | undefined
  function Harness({ client, location }: { client: VaultClient; location: FileLocation }) {
    actions = useFindActions(client, location, prefix)
    return null
  }
  const render = (client = initialClient, target = initialLocation) => {
    act(() => root.render(<Harness client={client} location={target} />))
  }
  render()
  return { render, current: () => {
    if (!actions) throw new Error('find action fixture not mounted')
    return actions
  } }
}

describe('synchronous find-action invalidation', () => {
  it('does not start an old download after reset in the same batch before the next render', async () => {
    const read = vi.fn(async () => new Response('must not read'))
    const { client } = fixture(read)
    const actions = actionFixture(client)
    const old = actions.current()
    await act(async () => {
      old.reset()
      old.download(object)
      old.share(object)
    })
    expect(read).not.toHaveBeenCalled()
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(actions.current().shareTarget).toBeUndefined()
  })

  it.each(['identity', 'A→B→A'] as const)('ignores an old reset while a fresh %s owner is active', async (transition) => {
    const first = fixture(async () => new Response('first client bytes'))
    const secondRead = vi.fn(async () => new Response('current client bytes'))
    const second = fixture(secondRead, 'current-token')
    const actions = actionFixture(first.client)
    const old = actions.current()
    if (transition === 'identity') actions.render(second.client)
    else {
      actions.render(first.client, { ...location, path: 'different/' })
      actions.render(first.client)
    }
    const current = actions.current()
    await act(async () => { current.share(object) })
    expect(actions.current().shareTarget).toBe(object)
    await act(async () => { old.reset() })
    expect(actions.current().shareTarget).toBe(object)
    await act(async () => { actions.current().download(object) })
    const active = transition === 'identity' ? second.fetcher : first.fetcher
    expect(active.mock.calls.filter(([input]) => String(input).includes('representation=content'))).toHaveLength(1)
    expect(downloadBlob).toHaveBeenCalledTimes(1)
  })
})

describe('share panel scope re-entry', () => {
  it('does not resurrect an old share panel after external A→B→A location changes', async () => {
    const { client, fetcher } = fixture(async () => { throw new Error('unexpected content request') })
    const { container, render } = mount(client)
    await click(container, '查找')
    await click(container, '分享')
    expect(container.querySelector('[aria-label="对象分享"]')).not.toBeNull()
    const shareReads = () => fetcher.mock.calls.filter(([input]) => new URL(String(input), 'http://localhost').pathname === '/v1/shares')
    expect(shareReads()).toHaveLength(1)

    render({ location: { ...location, path: 'other/' } })
    expect(container.querySelector('[aria-label="对象分享"]')).toBeNull()
    render({ location })
    expect(container.querySelector('[aria-label="对象分享"]')).toBeNull()
    expect(shareReads()).toHaveLength(1)
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
    await click(container, '分享')
    expect(container.querySelector('[aria-label="对象分享"]')).not.toBeNull()
    expect(shareReads()).toHaveLength(2)
  })
})
