import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { IrisProvider } from '@iris-ui-kit/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Shell } from './Shell'
import { useEditNavigationGuard } from './hooks/useEditNavigationGuard'
import { vaultSkin } from './skin'

const observed = vi.hoisted(() => ({
  logout: vi.fn(), login: vi.fn(), expire: () => {},
  auth: { session: undefined as { accessToken: string } | undefined, login: () => {}, logout: () => {} },
}))
vi.mock('./auth/AuthProvider', () => ({ useAuth: () => observed.auth }))
vi.mock('./pages/object/ObjectPage', () => ({ ObjectPage: () => {
  const [risk, setRisk] = React.useState({ dirty: false, pending: false })
  useEditNavigationGuard(risk)
  return <section aria-label="待保护的编辑器">
    <button onClick={() => setRisk({ dirty: true, pending: false })}>编辑草稿</button>
    <button onClick={() => setRisk({ dirty: false, pending: true })}>保存待确认</button>
    <p>{risk.dirty ? '当前未保存草稿' : risk.pending ? '当前保存待核对' : '当前没有修改'}</p>
  </section>
} }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let mounted: { root: Root; container: HTMLDivElement } | undefined

// Mirrors AuthGate: clearing authentication immediately unmounts the workspace.
function AuthHarness(): React.ReactElement {
  const [session, setSession] = React.useState<{ accessToken: string } | undefined>({ accessToken: 'synthetic-test-token' })
  observed.expire = () => setSession(undefined)
  observed.auth = { session, login: observed.login, logout: () => { observed.logout(); setSession(undefined) } }
  return <IrisProvider skin={vaultSkin}>{session ? <Shell config={{ apiBase: '/v1',
    oidcLoginPath: '/auth/oidc/login', oidcLogoutPath: '/auth/oidc/logout', allowAnonymous: false }} />
    : <p>会话已结束</p>}</IrisProvider>
}

async function render(): Promise<HTMLElement> {
  window.history.replaceState(null, '', '#/object%2Fdocs%2Ffile.txt')
  const container = document.createElement('div')
  document.body.append(container)
  mounted = { root: createRoot(container), container }
  await act(async () => { mounted?.root.render(<AuthHarness />) })
  return container
}

async function click(container: HTMLElement, label: string): Promise<void> {
  const target = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === label)
  if (!target) throw new Error(`missing button ${label}`)
  await act(async () => { target.click() })
}

beforeEach(() => {
  observed.logout.mockClear()
  observed.login.mockClear()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ authenticated: true,
    tenant_id: 'default', subject_id: 'reader', principal_kind: 'user', roles: [], groups: [], scopes: ['read'],
  }), { headers: { 'Content-Type': 'application/json' } })))
})

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '#/')
})

describe('explicit logout preserves the edit navigation contract', () => {
  it('does not clear authentication or unmount a dirty editor when logout is rejected', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const container = await render()
    await click(container, '编辑草稿')
    const editor = container.querySelector('[aria-label="待保护的编辑器"]')
    await click(container, '退出')
    expect(confirm).toHaveBeenCalledExactlyOnceWith('有尚未保存的修改。离开将丢弃本地编辑，确定离开？')
    expect(observed.logout).not.toHaveBeenCalled()
    expect(container.querySelector('[aria-label="待保护的编辑器"]')).toBe(editor)
    expect(container.textContent).toContain('当前未保存草稿')
    expect(observed.auth.session).toBeDefined()
  })

  it('executes the explicit logout once after the dirty draft warning is accepted', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const container = await render()
    await click(container, '编辑草稿')
    await click(container, '退出')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(observed.logout).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('会话已结束')
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(false)
  })

  it('retains an unconfirmed save when the pending logout warning is rejected', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const container = await render()
    await click(container, '保存待确认')
    await click(container, '退出')
    expect(confirm).toHaveBeenCalledExactlyOnceWith('保存结果尚未确认。离开会丢弃本地编辑，已发送的请求仍可能生效。确定离开？')
    expect(observed.logout).not.toHaveBeenCalled()
    expect(container.textContent).toContain('当前保存待核对')
    expect(observed.auth.session).toBeDefined()
  })

  it('logs out a clean session without a confirmation', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const container = await render()
    await click(container, '退出')
    expect(confirm).not.toHaveBeenCalled()
    expect(observed.logout).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('会话已结束')
  })

  it.each(['编辑草稿', '保存待确认'])('does not block passive authentication expiry with %s', async (action) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const container = await render()
    await click(container, action)
    await act(async () => { observed.expire() })
    expect(confirm).not.toHaveBeenCalled()
    expect(observed.logout).not.toHaveBeenCalled()
    expect(container.textContent).toContain('会话已结束')
    expect(container.querySelector('[aria-label="待保护的编辑器"]')).toBeNull()
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(false)
  })
})
