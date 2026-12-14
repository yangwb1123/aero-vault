import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let root: Root | undefined
let container: HTMLDivElement

afterEach(() => {
  if (root) act(() => root?.unmount())
  root = undefined
  container?.remove()
  window.history.replaceState(null, '', '/')
  delete window.__AERO_VAULT_WEB_CONFIG__
  vi.unstubAllGlobals()
})

async function mount(hash: string) {
  window.history.replaceState(null, '', `/ui/${hash}`)
  window.__AERO_VAULT_WEB_CONFIG__ = { allowAnonymous: false }
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(<React.StrictMode><App /></React.StrictMode>)
  })
  await act(async () => { await vi.dynamicImportSettled() })
  return fetcher
}

it('renders an anonymous share route without mounting the authenticated workbench or making any request', async () => {
  const fetcher = await mount('#/share/recipient-token')
  expect(container.querySelector('h1')?.textContent).toBe('接收分享文件')
  expect(container.querySelector('.shell-toolbar')).toBeNull()
  expect(container.textContent).not.toContain('使用 Snaplink 登录')
  expect(fetcher).not.toHaveBeenCalled()
})

it.each(['#/share/', '#/share/bad%2Ftoken', '#/share/%', '#/share'])('shows an invalid link for %s without probing', async (hash) => {
  const fetcher = await mount(hash)
  expect(container.textContent).toContain('分享链接无效')
  expect(container.querySelector('form')).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
})

it('keeps normal pages behind login and follows share navigation without account requests', async () => {
  const fetcher = await mount('#/files')
  expect(container.textContent).toContain('使用 Snaplink 登录')
  await act(async () => {
    window.history.replaceState(null, '', '#/share/next-token')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(container.querySelector('h1')?.textContent).toBe('接收分享文件')
  expect(fetcher).not.toHaveBeenCalled()
})
