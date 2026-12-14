import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLazyPage } from './LazyPage'
import { PageBoundary } from './PageBoundary'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

type PageModule<P extends object = Record<string, never>> = { default: (props: P) => React.ReactElement }

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void; reject(reason: unknown): void } {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline })
  return { promise, resolve, reject }
}

let mounted: { container: HTMLDivElement; root: Root } | undefined

async function render(element: React.ReactElement): Promise<HTMLDivElement> {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  await act(async () => mounted?.root.render(element))
  return mounted.container
}

async function click(container: HTMLElement, label: string): Promise<void> {
  const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === label)
  if (!button) throw new Error(`missing button: ${label}`)
  await act(async () => button.click())
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

describe('lazy page loading and recovery', () => {
  it('loads only when mounted, exposes a loading status, and forwards current props without reimporting', async () => {
    const pending = deferred<PageModule<{ label: string }>>()
    const loader = vi.fn(() => pending.promise)
    const Page = createLazyPage(loader)
    expect(loader).not.toHaveBeenCalled()

    const container = await render(<PageBoundary><Page label="初始对象" /></PageBoundary>)
    expect(loader).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role="status"]')?.textContent).toContain('正在加载页面')
    await render(<PageBoundary><Page label="当前对象" /></PageBoundary>)
    await act(async () => pending.resolve({ default: ({ label }) => <h1>{label}</h1> }))

    expect(container.querySelector('h1')?.textContent).toBe('当前对象')
    expect(container.textContent).not.toContain('初始对象')
    expect(container.querySelector('[role="status"]')).toBeNull()
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('uses a safe import failure and retries by calling the loader again only after an explicit click', async () => {
    const failed = deferred<PageModule>()
    const retry = deferred<PageModule>()
    const loader = vi.fn<() => Promise<PageModule>>().mockReturnValueOnce(failed.promise).mockReturnValueOnce(retry.promise)
    const Page = createLazyPage(loader)
    const container = await render(<PageBoundary><Page /></PageBoundary>)
    await act(async () => failed.reject(new Error('private bundle URL and synthetic-token')))

    expect(container.textContent).toContain('页面加载失败')
    expect(container.textContent).toContain('页面资源暂时无法加载，请重试。')
    expect(container.textContent).not.toContain('页面渲染失败')
    expect(container.textContent).not.toContain('synthetic-token')
    expect(loader).toHaveBeenCalledTimes(1)

    await click(container, '重试加载')
    expect(loader).toHaveBeenCalledTimes(2)
    expect(container.querySelector('[role="status"]')?.textContent).toContain('正在加载页面')
    await act(async () => retry.resolve({ default: () => <h1>页面重新加载成功</h1> }))
    expect(container.querySelector('h1')?.textContent).toBe('页面重新加载成功')
    expect(container.textContent).not.toContain('页面加载失败')
  })

  it('leaves ordinary render failures to PageBoundary even when an error imitates the import error name', async () => {
    let failed = true
    function RenderPage(): React.ReactElement {
      if (failed) throw Object.assign(new Error('private render detail'), { name: 'PageImportFailure' })
      return <h1>渲染已恢复</h1>
    }
    const loader = vi.fn(async () => ({ default: RenderPage }))
    const Page = createLazyPage(loader)
    const container = await render(<PageBoundary><Page /></PageBoundary>)

    expect(container.textContent).toContain('页面渲染失败')
    expect(container.textContent).not.toContain('页面加载失败')
    expect(container.textContent).not.toContain('private render detail')
    expect([...container.querySelectorAll('button')].some((button) => button.textContent === '重试加载')).toBe(false)
    failed = false
    await click(container, '重试')
    expect(container.querySelector('h1')?.textContent).toBe('渲染已恢复')
  })
})

describe('lazy page mount isolation', () => {
  it('does not let an old import rejection replace the new route after leaving its page', async () => {
    const oldImport = deferred<PageModule>()
    const currentImport = deferred<PageModule>()
    const oldLoader = vi.fn(() => oldImport.promise)
    const currentLoader = vi.fn(() => currentImport.promise)
    const OldPage = createLazyPage(oldLoader)
    const CurrentPage = createLazyPage(currentLoader)
    const container = await render(<PageBoundary resetKey="old"><OldPage /></PageBoundary>)
    await render(<PageBoundary resetKey="current"><CurrentPage /></PageBoundary>)
    await act(async () => currentImport.resolve({ default: () => <h1>当前路由</h1> }))
    await act(async () => oldImport.reject(new Error('old route import rejected late')))

    expect(container.querySelector('h1')?.textContent).toBe('当前路由')
    expect(container.textContent).not.toContain('页面加载失败')
    expect(container.textContent).not.toContain('页面渲染失败')
    expect(oldLoader).toHaveBeenCalledTimes(1)
    expect(currentLoader).toHaveBeenCalledTimes(1)
  })

  it('keeps a remounted identity independent of the old mount pending import and rejection', async () => {
    const oldImport = deferred<PageModule<{ identity: string }>>()
    const currentImport = deferred<PageModule<{ identity: string }>>()
    const loader = vi.fn<() => Promise<PageModule<{ identity: string }>>>()
      .mockReturnValueOnce(oldImport.promise).mockReturnValueOnce(currentImport.promise)
    const Page = createLazyPage(loader)
    const container = await render(<PageBoundary key="session-A"><Page identity="旧身份" /></PageBoundary>)
    await render(<PageBoundary key="session-B"><Page identity="当前身份" /></PageBoundary>)
    expect(loader).toHaveBeenCalledTimes(2)
    await act(async () => currentImport.resolve({ default: ({ identity }) => <h1>{identity}</h1> }))
    await act(async () => oldImport.reject(new Error('old identity import rejected late')))

    expect(container.querySelector('h1')?.textContent).toBe('当前身份')
    expect(container.textContent).not.toContain('旧身份')
    expect(container.textContent).not.toContain('页面加载失败')
    expect(container.textContent).not.toContain('页面渲染失败')
  })

  it('does not retain a rejected lazy promise after leaving and returning to the same page', async () => {
    const first = deferred<PageModule>()
    const second = deferred<PageModule>()
    const loader = vi.fn<() => Promise<PageModule>>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const Page = createLazyPage(loader)
    const container = await render(<PageBoundary resetKey="files"><Page /></PageBoundary>)
    await act(async () => first.reject(new Error('first visit failed')))
    expect(container.textContent).toContain('页面加载失败')
    await render(<PageBoundary resetKey="other"><h1>其他页面</h1></PageBoundary>)
    await render(<PageBoundary resetKey="files"><Page /></PageBoundary>)

    expect(loader).toHaveBeenCalledTimes(2)
    expect(container.textContent).not.toContain('页面加载失败')
    expect(container.querySelector('[role="status"]')?.textContent).toContain('正在加载页面')
    await act(async () => second.resolve({ default: () => <h1>再次打开成功</h1> }))
    expect(container.querySelector('h1')?.textContent).toBe('再次打开成功')
  })
})
