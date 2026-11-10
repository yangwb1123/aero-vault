import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { IrisProvider } from '@iris-ui-kit/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Shell } from './Shell'
import { vaultSkin } from './skin'

vi.mock('./auth/AuthProvider', () => ({ useAuth: () => ({ login: vi.fn(), logout: vi.fn() }) }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined

function render() {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    authenticated: false, tenant_id: 'local-test', principal_kind: 'anonymous', roles: [], groups: [], scopes: [],
  }), { headers: { 'Content-Type': 'application/json' } })))
  window.history.replaceState(null, '', '#/services')
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { container, root }
  act(() => root.render(<IrisProvider skin={vaultSkin}><Shell config={{ apiBase: '/v1',
    oidcLoginPath: '/auth/oidc/login', oidcLogoutPath: '/auth/oidc/logout', allowAnonymous: true }} /></IrisProvider>))
  return container
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '#/')
})

describe('workbench navigation on compact screens', () => {
  it('starts compact, allows expansion, and adapts at the breakpoint without changing the route', async () => {
    let compact = true
    const listeners = new Set<() => void>()
    vi.stubGlobal('matchMedia', vi.fn(() => ({ get matches() { return compact },
      addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
    })))
    const container = render()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    const sidebar = container.querySelector('[data-iris-sidebar-layout]')!
    expect(sidebar.hasAttribute('data-collapsed')).toBe(true)
    act(() => container.querySelector<HTMLButtonElement>('[data-iris-admin-collapse]')!.click())
    expect(sidebar.hasAttribute('data-collapsed')).toBe(false)
    act(() => { compact = false; listeners.forEach((listener) => listener()) })
    expect(sidebar.hasAttribute('data-collapsed')).toBe(false)
    act(() => { compact = true; listeners.forEach((listener) => listener()) })
    expect(sidebar.hasAttribute('data-collapsed')).toBe(true)
    expect(window.location.hash).toBe('#/services')
    act(() => mounted?.root.unmount())
    mounted = undefined
    expect(listeners.size).toBe(0)
    container.remove()
  })

  it('moves keyboard focus to the workspace while preserving the current hash route', async () => {
    const container = render()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    act(() => container.querySelector<HTMLAnchorElement>('.workspace-skip')!.click())
    expect(document.activeElement).toBe(container.querySelector('#vault-workspace'))
    expect(window.location.hash).toBe('#/services')
  })
})
