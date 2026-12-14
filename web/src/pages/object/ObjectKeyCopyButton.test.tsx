import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectKeyCopyButton } from './ObjectKeyCopyButton'

const observed = vi.hoisted(() => ({ clicks: [] as Array<() => void> }))
// Capture callbacks at the component boundary so stale clicks are exercised
// directly, rather than accidentally dispatching the new DOM event handler.
vi.mock('@iris-ui-kit/react', () => ({ IrisButton: ({ children, onClick, disabled, ...props }: {
  children: React.ReactNode; onClick(): void; disabled?: boolean; 'aria-label'?: string
}) => {
  observed.clicks.push(onClick)
  return <button disabled={disabled} aria-label={props['aria-label']} onClick={onClick}>{children}</button>
} }))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const opaqueKey = ' 资料/é😀%2F+?#.txt \r\nsecond\rthird\n '
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
let mounted: { container: HTMLDivElement; root: Root } | undefined
let fetcher: ReturnType<typeof vi.fn>

function deferred() {
  let resolve!: () => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<void>((accept, decline) => { resolve = accept; reject = decline })
  return { promise, resolve, reject }
}

function clipboard(value: unknown): void {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value })
}

async function render(objectKey: string, scopeToken: object): Promise<HTMLDivElement> {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  await act(async () => mounted?.root.render(<React.StrictMode>
    <ObjectKeyCopyButton objectKey={objectKey} scopeToken={scopeToken} />
  </React.StrictMode>))
  return mounted.container
}

function button(container: HTMLElement): HTMLButtonElement {
  const result = container.querySelector<HTMLButtonElement>('button[aria-label="复制完整 Key"]')
  if (!result) throw new Error('missing copy button')
  return result
}

function currentClick(): () => void {
  const callback = observed.clicks.at(-1)
  if (!callback) throw new Error('missing captured copy callback')
  return callback
}

beforeEach(() => {
  observed.clicks.length = 0
  fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
})

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
  else Reflect.deleteProperty(navigator, 'clipboard')
  expect(fetcher).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('explicit exact Key copying', () => {
  it('does not copy on mount and reports success only after the exact Unicode and control-character write fulfills', async () => {
    const pending = deferred()
    const writeText = vi.fn(() => pending.promise)
    clipboard({ writeText })
    const container = await render(opaqueKey, {})
    expect(writeText).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain('完整 Key 已复制。')
    expect(button(container).textContent).toBe('复制 Key')
    await act(async () => button(container).click())
    expect(writeText).toHaveBeenCalledExactlyOnceWith(opaqueKey)
    expect(button(container).disabled).toBe(true)
    expect(container.textContent).not.toContain('完整 Key 已复制。')
    await act(async () => pending.resolve())
    expect(container.textContent).toContain('完整 Key 已复制。')
    expect(button(container).disabled).toBe(false)
  })

  it.each(['missing', 'missing-method', 'reject', 'throw', 'no-promise'])('offers exact readonly manual text on %s without exposing errors or claiming success', async (failure) => {
    const writeText = vi.fn(() => {
      if (failure === 'throw') throw new Error('private clipboard failure with synthetic-secret')
      if (failure === 'no-promise') return undefined
      return Promise.reject(new Error('private clipboard failure with synthetic-secret'))
    })
    clipboard(failure === 'missing' ? undefined : failure === 'missing-method' ? {} : { writeText })
    const container = await render(opaqueKey, {})
    await act(async () => button(container).click())
    expect(container.textContent).toContain('复制失败，请手动选取下方完整 Key。')
    const manual = container.querySelector<HTMLElement>('[aria-label="待手动复制的完整 Key"]')
    expect(manual?.getAttribute('role')).toBe('textbox')
    expect(manual?.getAttribute('aria-readonly')).toBe('true')
    expect(manual?.tabIndex).toBe(0)
    expect(manual?.textContent).toBe(opaqueKey)
    expect(container.textContent).not.toContain('完整 Key 已复制。')
    expect(container.textContent).not.toContain('synthetic-secret')
    expect(button(container).disabled).toBe(false)
  })

  it('holds a synchronous lock across same-tick clicks and permits only an explicit retry after rejection', async () => {
    const pending = deferred()
    const writeText = vi.fn().mockImplementationOnce(() => pending.promise).mockResolvedValue(undefined)
    clipboard({ writeText })
    const container = await render(opaqueKey, {})
    const click = currentClick()
    act(() => { click(); click(); button(container).click() })
    expect(writeText).toHaveBeenCalledTimes(1)
    await act(async () => pending.reject(new Error('not allowed')))
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role="textbox"]')?.textContent).toBe(opaqueKey)
    await act(async () => button(container).click())
    expect(writeText).toHaveBeenNthCalledWith(2, opaqueKey)
    expect(container.textContent).toContain('完整 Key 已复制。')
    expect(container.querySelector('[role="textbox"]')).toBeNull()
  })
})

describe('copy ownership and delayed completions', () => {
  it.each(['key', 'scope'] as const)('clears feedback and ignores old click closures when %s changes', async (change) => {
    const writeText = vi.fn(async () => undefined)
    clipboard({ writeText })
    const original = {}
    const container = await render(opaqueKey, original)
    const oldClick = currentClick()
    await act(async () => button(container).click())
    expect(container.textContent).toContain('完整 Key 已复制。')
    const key = change === 'key' ? 'new exact %2F Key ' : opaqueKey
    await render(key, change === 'scope' ? {} : original)
    expect(container.textContent).not.toContain('完整 Key 已复制。')
    act(() => oldClick())
    expect(writeText).toHaveBeenCalledTimes(1)
    await act(async () => button(container).click())
    expect(writeText).toHaveBeenNthCalledWith(2, key)
  })

  it.each(['fulfill', 'reject'] as const)('does not let an old %s or finally pollute a replacement scope or unlock its pending copy', async (outcome) => {
    const old = deferred()
    const current = deferred()
    const writeText = vi.fn().mockImplementationOnce(() => old.promise).mockImplementationOnce(() => current.promise)
    clipboard({ writeText })
    const container = await render('old Key', {})
    await act(async () => button(container).click())
    await render('current Key', {})
    await act(async () => button(container).click())
    const newClick = currentClick()
    await act(async () => outcome === 'fulfill' ? old.resolve() : old.reject(new Error('old failure')))
    expect(container.textContent).toContain('正在复制完整 Key')
    expect(container.textContent).not.toContain('完整 Key 已复制。')
    expect(container.querySelector('[role="textbox"]')).toBeNull()
    act(() => newClick())
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(button(container).disabled).toBe(true)
    await act(async () => current.resolve())
    expect(container.textContent).toContain('完整 Key 已复制。')
    expect(writeText.mock.calls.map(([key]) => key)).toEqual(['old Key', 'current Key'])
  })

  it('keeps A to B to A generations separate even when the same scope token and Key return', async () => {
    const pending = deferred()
    const writeText = vi.fn().mockImplementationOnce(() => pending.promise).mockResolvedValue(undefined)
    clipboard({ writeText })
    const token = {}
    const container = await render(opaqueKey, token)
    const oldClick = currentClick()
    await act(async () => button(container).click())
    await render('other', {})
    await render(opaqueKey, token)
    act(() => oldClick())
    expect(writeText).toHaveBeenCalledTimes(1)
    await act(async () => pending.resolve())
    expect(container.textContent).not.toContain('完整 Key 已复制。')
    expect(container.querySelector('[role="textbox"]')).toBeNull()
    await act(async () => button(container).click())
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain('完整 Key 已复制。')
  })

  it.each(['fulfill', 'reject'] as const)('ignores stale clicks and a pending %s after unmount without restoring feedback on a new mount', async (outcome) => {
    const pending = deferred()
    const writeText = vi.fn(() => pending.promise)
    clipboard({ writeText })
    const container = await render(opaqueKey, {})
    const oldClick = currentClick()
    await act(async () => button(container).click())
    act(() => mounted?.root.unmount())
    mounted = undefined
    container.remove()
    act(() => oldClick())
    expect(writeText).toHaveBeenCalledTimes(1)
    await act(async () => outcome === 'fulfill' ? pending.resolve() : pending.reject(new Error('old detached failure')))
    const next = await render('next Key', {})
    expect(next.textContent).not.toContain('完整 Key 已复制。')
    expect(next.querySelector('[role="textbox"]')).toBeNull()
    expect(writeText).toHaveBeenCalledTimes(1)
  })
})
