import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { IrisProvider } from '@iris-ui-kit/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WebConfig } from './config'
import { Shell } from './Shell'
import { fileLocationRoute, parseFileLocationRoute, type FileLocation } from './pages/files/fileLocation'
import { parseObjectRoute, routeFromHash } from './router'
import { vaultSkin } from './skin'

vi.mock('./auth/AuthProvider', () => ({ useAuth: () => ({ login: vi.fn(), logout: vi.fn() }) }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const config: WebConfig = {
  apiBase: '/v1', oidcLoginPath: '/auth/oidc/login', oidcLogoutPath: '/auth/oidc/logout', allowAnonymous: true,
}
const path = ' retained/目录%2F+?# /'
const query = ' Raw%2F+?#_ '
const key = `${query}/deep/ report%2F+?#.txt `
const location: FileLocation = { path, view: 'mine', deleted: true, find: query }
let mounted: { container: HTMLDivElement; root: Root } | undefined
let restored: boolean
let fetcher: ReturnType<typeof vi.fn>
function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}
function file(): object {
  return { bucket: 'default', key, size: 4, etag: 'etag', backend: 'local',
    created_at: '2026-10-06T10:00:00Z', updated_at: '2026-10-06T10:00:00Z' }
}
async function reply(request: RequestInfo | URL): Promise<Response> {
  const url = new URL(String(request), 'http://localhost')
  if (url.pathname === '/v1/session') return json({ authenticated: true, tenant_id: 'default',
    subject_id: 'file-user', principal_kind: 'user', roles: [], groups: [], scopes: ['read', 'write'] })
  if (url.pathname === '/v1/folders') return json({ prefix: url.searchParams.get('path') ?? '', items: [] })
  if (url.pathname === '/v1/files') return json({ objects: url.searchParams.get('prefix') === query &&
    !(url.searchParams.get('deleted') && restored) ? [file()] : [], has_more: false })
  if (url.pathname.endsWith('/restore')) {
    expect(decodeURIComponent(url.pathname.slice('/v1/files/'.length, -'/restore'.length))).toBe(key)
    restored = true
    return json({ status: 'restored' })
  }
  if (url.searchParams.get('representation') === 'content') {
    expect(decodeURIComponent(url.pathname.slice('/v1/files/'.length))).toBe(key)
    return new Response('bytes', { headers: { 'Content-Type': 'application/octet-stream' } })
  }
  throw new Error(`unexpected request ${url.pathname}`)
}
beforeEach(() => {
  restored = false
  fetcher = vi.fn(reply)
  vi.stubGlobal('fetch', fetcher)
  window.history.replaceState(null, '', `#/${encodeURIComponent(fileLocationRoute(location))}`)
})
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '#/')
})
function render(): HTMLDivElement {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { container, root }
  act(() => root.render(<IrisProvider skin={vaultSkin}><Shell config={config} /></IrisProvider>))
  return container
}
function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  expect(found, `missing ${label}`).toBeDefined()
  return found!
}
async function settle(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled()
    await new Promise((resolve) => window.setTimeout(resolve, 0))
  })
}
async function click(element: HTMLElement): Promise<void> {
  await act(async () => { element.click(); await Promise.resolve() })
  await settle()
  await settle()
}
async function edit(container: HTMLElement, query: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="字面 Key 前缀"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, query)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function historyMove(direction: 'back' | 'forward'): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve, reject) => {
      const changed = () => { window.clearTimeout(timer); resolve() }
      const timer = window.setTimeout(() => {
        window.removeEventListener('hashchange', changed)
        reject(new Error('history did not change'))
      }, 300)
      window.addEventListener('hashchange', changed, { once: true })
      window.history[direction]()
    })
  })
  await settle()
}
function expectScope(container: HTMLElement, expected = location): void {
  expect(parseFileLocationRoute(routeFromHash('overview'))).toEqual(expected)
  expect(container.querySelector('h1')?.textContent).toBe('Key 前缀查找')
  expect(container.querySelector<HTMLInputElement>('input[aria-label="字面 Key 前缀"]')?.value).toBe(expected.find)
  expect(button(container, expected.view === 'mine' ? '我的文件' : '可访问文件').getAttribute('aria-pressed')).toBe('true')
  expect(container.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe(String(expected.deleted))
}
function fileReads(): URL[] {
  return fetcher.mock.calls.map(([request]) => new URL(String(request), 'http://localhost'))
    .filter((url) => url.pathname === '/v1/files')
}

  it.each([false, true])('keeps literal query, browse directory, view and recycle with deleted=%s', async (deleted) => {
    const scope = { ...location, deleted }
    window.history.replaceState(null, '', `#/${encodeURIComponent(fileLocationRoute(scope))}`)
    const container = render()
    await settle()
    expectScope(container, scope)
    expect(fileReads()).toHaveLength(0)
    await click(button(container, '查找'))
    expect(fileReads()).toHaveLength(1)
    expect(Object.fromEntries(fileReads()[0].searchParams)).toEqual({ limit: '200', view: 'mine', prefix: query,
      ...(deleted ? { deleted: 'true' } : {}) })
    await click(button(container, '详情'))
    expect(parseObjectRoute(routeFromHash('overview'))).toEqual({ key, deleted, returnTo: scope })
    expect(container.querySelector('h1')?.textContent).toBe(key)
    await historyMove('back')
    expectScope(container, scope)
    expect(container.textContent).toContain('尚未查找')
    expect(fileReads()).toHaveLength(1)
    await historyMove('forward')
    expect(parseObjectRoute(routeFromHash('overview'))?.returnTo).toEqual(scope)
    await click(button(container, '返回文件'))
    expectScope(container, scope)
    await click(button(container, '查找'))
    expect(container.querySelector('tbody')?.textContent).toContain(key)
    expect(fileReads()).toHaveLength(2)
  })

  it('enters find from a directory, saves raw non-directory query, and returns to the retained browse scope', async () => {
    const browse = { path, view: 'mine' as const, deleted: true }
    window.history.replaceState(null, '', `#/${encodeURIComponent(fileLocationRoute(browse))}`)
    const container = render()
    await settle()
    await click(button(container, 'Key 前缀查找'))
    expectScope(container, { ...browse, find: path })
    await edit(container, query)
    const before = fileReads().length
    await click(button(container, '查找'))
    expectScope(container)
    expect(fileReads()).toHaveLength(before + 1)
    await click(button(container, '详情'))
    expect(parseObjectRoute(routeFromHash('overview'))?.returnTo).toEqual(location)
    await click(button(container, '返回文件'))
    expectScope(container)
    await click(button(container, '返回目录浏览'))
    expect(parseFileLocationRoute(routeFromHash('overview'))).toEqual(browse)
    expect(container.querySelector<HTMLInputElement>('input[placeholder="目录路径，例如 team/docs/"]')?.value).toBe(path)
  })

  it('restores find query and scope with Back/Forward between committed queries without automatic reads', async () => {
    const container = render()
    await settle()
    await click(button(container, '查找'))
    await edit(container, 'Other%2F ')
    await click(button(container, '查找'))
    expectScope(container, { ...location, find: 'Other%2F ' })
    expect(container.textContent).toContain('没有匹配文件')
    const count = fileReads().length
    await historyMove('back')
    expectScope(container)
    expect(container.textContent).toContain('尚未查找')
    await historyMove('forward')
    expectScope(container, { ...location, find: 'Other%2F ' })
    expect(container.textContent).toContain('尚未查找')
    expect(fileReads()).toHaveLength(count)
  })

  it('retains find scope through existing object recovery without implying that return replays a mutation', async () => {
    const container = render()
    await settle()
    await click(button(container, '查找'))
    await click(button(container, '详情'))
    await click(button(container, '恢复对象'))
    expect(parseObjectRoute(routeFromHash('overview'))).toEqual({ key, deleted: false, returnTo: location })
    expect(container.textContent).not.toContain('恢复对象')
    await click(button(container, '返回文件'))
    expectScope(container)
    expect(container.textContent).toContain('尚未查找')
    await click(button(container, '查找'))
    expect(container.textContent).toContain('没有匹配文件')
    expect(fetcher.mock.calls.filter(([request]) => String(request).endsWith('/restore'))).toHaveLength(1)
    expect(fetcher.mock.calls.every(([request]) => !String(request).includes('/search'))).toBe(true)
  })
