import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { IrisProvider } from '@iris-ui-kit/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Shell } from './Shell'
import { vaultSkin } from './skin'

const observed = vi.hoisted(() => ({
  bucketsModule: vi.fn(), departmentsModule: vi.fn(), operationsModule: vi.fn(),
  management: { buckets: false, departments: false, operations: false },
}))

vi.mock('./auth/AuthProvider', () => ({ useAuth: () => ({
  session: { accessToken: 'synthetic-test-token' }, login: vi.fn(), logout: vi.fn(),
}) }))
vi.mock('./hooks/useSessionNavigation', () => ({ useSessionNavigation: () => ({
  session: { authenticated: true, tenant_id: 'default', subject_id: 'reader' },
  status: 'ready', management: observed.management, operatorLoading: false, operatorFailed: false, reload: vi.fn(),
}) }))
vi.mock('./pages/buckets/BucketsPage', () => {
  observed.bucketsModule()
  return { BucketsPage: () => <h1>已加载存储桶页面</h1> }
})
vi.mock('./pages/departments/DepartmentsPage', () => {
  observed.departmentsModule()
  return { DepartmentsPage: () => <h1>已加载部门页面</h1> }
})
vi.mock('./pages/operations/OperationsPage', () => {
  observed.operationsModule()
  return { OperationsPage: () => <h1>已加载运维页面</h1> }
})

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined

function workspace(): React.ReactElement {
  return <IrisProvider skin={vaultSkin}><Shell config={{ apiBase: '/v1',
    oidcLoginPath: '/auth/oidc/login', oidcLogoutPath: '/auth/oidc/logout', allowAnonymous: false,
  }} /></IrisProvider>
}

async function navigate(route: string): Promise<void> {
  await act(async () => {
    window.history.replaceState(null, '', `#/${route}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

it('does not import unavailable management pages and imports only the confirmed current page', async () => {
  window.history.replaceState(null, '', '#/buckets')
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const container = document.createElement('div')
  document.body.append(container)
  mounted = { container, root: createRoot(container) }
  await act(async () => mounted?.root.render(workspace()))
  for (const route of ['buckets', 'departments', 'operations']) {
    await navigate(route)
    expect(container.querySelector('h1')?.textContent).toBe('管理入口暂不可用')
    expect(observed.bucketsModule).not.toHaveBeenCalled()
    expect(observed.departmentsModule).not.toHaveBeenCalled()
    expect(observed.operationsModule).not.toHaveBeenCalled()
  }

  observed.management.buckets = true
  await navigate('buckets')
  expect(container.querySelector('h1')?.textContent).toBe('已加载存储桶页面')
  expect(observed.bucketsModule).toHaveBeenCalledTimes(1)
  expect(observed.departmentsModule).not.toHaveBeenCalled()
  expect(observed.operationsModule).not.toHaveBeenCalled()
  expect(fetcher).not.toHaveBeenCalled()
})
