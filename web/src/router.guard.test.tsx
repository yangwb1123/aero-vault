import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useHashRoute } from './router'
import { useEditNavigationGuard } from './hooks/useEditNavigationGuard'
import { runGuardedNavigation } from './navigationGuard'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { root: Root; container: HTMLDivElement } | undefined
let dirty = false
let pending = false
const observers: Array<{ route: string; navigate(next: string, options?: { replace?: boolean }): void }> = []

function Observer({ index }: { index: number }) {
  const [route, navigate] = useHashRoute('overview')
  observers[index] = { route, navigate }
  return <span data-observer={index}>{route}</span>
}
function Editor() {
  useEditNavigationGuard({ dirty, pending })
  return null
}
function Surface({ editor = true }: { editor?: boolean }) {
  return <><Observer index={0} /><Observer index={1} />{editor ? <Editor /> : null}</>
}
async function mount(hash = '#/object/original') {
  window.history.replaceState(null, '', `/ui/${hash}`)
  const container = document.createElement('div')
  document.body.append(container)
  mounted = { container, root: createRoot(container) }
  await act(async () => mounted?.root.render(<Surface />))
}
async function changeHash(hash: string) {
  await act(async () => {
    window.history.replaceState(null, '', hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
}
async function flushHash() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  observers.length = 0
  dirty = false; pending = false
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

describe('shared hash navigation and unsaved edit guards', () => {
  it('rejects controlled navigation once for both observers and preserves the current URL', async () => {
    dirty = true
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await mount()
    act(() => observers[1].navigate('files'))
    await flushHash()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(window.location.hash).toBe('#/object/original')
    expect(observers.map((item) => item.route)).toEqual(['object/original', 'object/original'])
  })

  it('approves a nested component/router action once and preserves a literal encoded object route', async () => {
    dirty = true
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await mount()
    const route = 'object/ 资料/%2F+?#.txt '
    act(() => { runGuardedNavigation(() => observers[1].navigate(route)) })
    await flushHash()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(observers.map((item) => item.route)).toEqual([route, route])
    expect(window.location.hash).toBe('#/' + encodeURIComponent(route))
  })

  it('blocks direct hash/history changes before either observer sees a share route', async () => {
    dirty = true
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await mount('#/object/%252F')
    await changeHash('#/share/recipient-token')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(window.location.hash).toBe('#/object/%252F')
    expect(observers.map((item) => item.route)).toEqual(['object/%2F', 'object/%2F'])
  })

  it('accepts direct hash changes once and synchronizes replaceState with both observers', async () => {
    dirty = true
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await mount()
    await changeHash('#/files')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(observers.map((item) => item.route)).toEqual(['files', 'files'])
    act(() => observers[0].navigate('object/next', { replace: true }))
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(observers.map((item) => item.route)).toEqual(['object/next', 'object/next'])
  })

  it('does not ask for the same route and removes the guard after drafts become clean', async () => {
    dirty = true
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await mount()
    act(() => observers[1].navigate('object/original'))
    expect(confirm).not.toHaveBeenCalled()
    dirty = false
    await act(async () => mounted?.root.render(<Surface />))
    act(() => observers[1].navigate('files'))
    await flushHash()
    expect(confirm).not.toHaveBeenCalled()
    expect(observers[1].route).toBe('files')
  })

  it('warns about pending write outcomes, supports beforeunload, and cleans up on forced unmount', async () => {
    pending = true
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await mount()
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    act(() => observers[1].navigate('files'))
    expect(confirm.mock.calls[0][0]).toContain('已发送的请求仍可能生效')
    await act(async () => mounted?.root.render(<Surface editor={false} />))
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)
    act(() => observers[1].navigate('files'))
    await flushHash()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(observers[1].route).toBe('files')
  })
})
