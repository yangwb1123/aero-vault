import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'

const observed = vi.hoisted(() => ({
  shellModule: vi.fn(), shareModule: vi.fn(), authMount: vi.fn(), useAuth: vi.fn(),
  status: 'anonymous',
}))

vi.mock('./Shell', () => {
  observed.shellModule()
  return { Shell: () => <h1>工作台模块</h1> }
})
vi.mock('./pages/share/ShareRecipientPage', () => {
  observed.shareModule()
  return { ShareRecipientPage: ({ token }: { token: string }) => <h1>公开接收：{token}</h1> }
})
vi.mock('./auth/AuthProvider', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => {
    observed.authMount()
    return <>{children}</>
  },
  useAuth: () => {
    observed.useAuth()
    return { status: observed.status, login: vi.fn(), continueAnonymous: vi.fn() }
  },
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  window.history.replaceState(null, '', '/')
  delete window.__AERO_VAULT_WEB_CONFIG__
  vi.unstubAllGlobals()
})

it('imports the public share independently, keeps login light, then imports Shell only after authentication', async () => {
  window.history.replaceState(null, '', '/ui/#/share/lazy-recipient')
  window.__AERO_VAULT_WEB_CONFIG__ = { allowAnonymous: false }
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const container = document.createElement('div')
  document.body.append(container)
  mounted = { container, root: createRoot(container) }
  await act(async () => mounted?.root.render(<React.StrictMode><App /></React.StrictMode>))

  expect(container.querySelector('h1')?.textContent).toBe('公开接收：lazy-recipient')
  expect(observed.shareModule).toHaveBeenCalledTimes(1)
  expect(observed.shellModule).not.toHaveBeenCalled()
  expect(observed.authMount).not.toHaveBeenCalled()
  expect(observed.useAuth).not.toHaveBeenCalled()
  expect(fetcher).not.toHaveBeenCalled()

  await act(async () => {
    window.history.replaceState(null, '', '#/files')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(container.textContent).toContain('使用 Snaplink 登录')
  expect(observed.authMount).toHaveBeenCalled()
  expect(observed.shellModule).not.toHaveBeenCalled()
  expect(fetcher).not.toHaveBeenCalled()

  observed.status = 'authenticated'
  await act(async () => mounted?.root.render(<React.StrictMode><App /></React.StrictMode>))
  expect(container.querySelector('h1')?.textContent).toBe('工作台模块')
  expect(observed.shellModule).toHaveBeenCalledTimes(1)
  expect(observed.shareModule).toHaveBeenCalledTimes(1)
  expect(fetcher).not.toHaveBeenCalled()
})
