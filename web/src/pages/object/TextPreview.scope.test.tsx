import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TextPreview } from './TextPreview'

const observed = vi.hoisted(() => ({ changes: [] as Array<(value: string) => void>, clicks: [] as Array<{ label: string; click(): void }> }))
vi.mock('@iris-ui-kit/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@iris-ui-kit/react')>()
  return { ...actual,
    IrisInput: (props: React.ComponentProps<typeof actual.IrisInput>) => {
      if (props.onChange) observed.changes.push((value) => props.onChange?.({ target: { value } } as React.ChangeEvent<HTMLInputElement>))
      return <actual.IrisInput {...props} />
    },
    IrisButton: (props: React.ComponentProps<typeof actual.IrisButton>) => {
      if (props.onClick && typeof props.children === 'string') observed.clicks.push({ label: props.children,
        click: () => props.onClick?.({} as React.MouseEvent<HTMLButtonElement>) })
      return <actual.IrisButton {...props} />
    },
  }
})
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined
const source = 'old old / new new'

function render(text: string, token: object): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<React.StrictMode><TextPreview text={text} partial scopeToken={token} /></React.StrictMode>))
  return mounted.container
}
function field(container: HTMLElement): HTMLInputElement {
  return container.querySelector<HTMLInputElement>('input[aria-label="在已加载预览中查找"]')!
}
function capture() {
  const click = (label: string) => [...observed.clicks].reverse().find((item) => item.label === label)!.click
  return { change: observed.changes.at(-1)!,
    clear: click('清空查找'), next: click('下一处'), previous: click('上一处') }
}
async function query(container: HTMLElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field(container), value)
    field(container).dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function active(container: HTMLElement): number {
  return [...container.querySelectorAll('mark')].findIndex((mark) => mark.getAttribute('aria-current') === 'true')
}
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  observed.changes = []
  observed.clicks = []
  vi.restoreAllMocks()
})

describe('preview search ownership', () => {
  it('clears search for a new scope and A to B to A, then rejects retained old input and navigation callbacks', async () => {
    const first = {}
    const second = {}
    const container = render(source, first)
    await query(container, 'old')
    const old = capture()
    act(() => old.next())
    expect(active(container)).toBe(1)
    render(source, second)
    expect(field(container).value).toBe('')
    expect(container.querySelectorAll('mark')).toHaveLength(0)
    render(source, first)
    expect(field(container).value).toBe('')
    await query(container, 'new')
    act(() => { old.change('old'); old.next(); old.previous(); old.clear() })
    expect(field(container).value).toBe('new')
    expect(active(container)).toBe(0)
    expect([...container.querySelectorAll('mark')].map((node) => node.textContent)).toEqual(['new', 'new'])
  })

  it('treats replacement text as a new body even if a standalone caller reuses its token', async () => {
    const token = {}
    const container = render(source, token)
    await query(container, 'old')
    const old = capture()
    render('replacement new new', token)
    expect(field(container).value).toBe('')
    expect(container.querySelector('pre')?.textContent).toBe('replacement new new')
    await query(container, 'new')
    act(() => { old.change('old'); old.clear(); old.next() })
    expect(field(container).value).toBe('new')
    expect(active(container)).toBe(0)
  })

  it('resets an identical-text new body when its owner token changes', async () => {
    const container = render(source, {})
    await query(container, 'old')
    act(() => capture().next())
    render(source, {})
    expect(field(container).value).toBe('')
    expect(container.querySelectorAll('mark')).toHaveLength(0)
  })

  it('does not update or scroll from callbacks retained after unmount', async () => {
    const container = render(source, {})
    await query(container, 'old')
    const old = capture()
    const scroll = vi.fn()
    Object.defineProperty(container.querySelector('mark[aria-current="true"]')!, 'scrollIntoView', { configurable: true, value: scroll })
    act(() => mounted?.root.render(null))
    const errors = vi.spyOn(console, 'error')
    act(() => { old.change('new'); old.next(); old.previous(); old.clear() })
    expect(container.childElementCount).toBe(0)
    expect(errors).not.toHaveBeenCalled()
    expect(scroll).not.toHaveBeenCalled()
  })

  it('keeps left and right searches independent and resets only the replaced pane', async () => {
    const leftToken = {}
    const rightToken = {}
    const container = render(source, leftToken)
    const panes = (token: object) => <><section aria-label="left"><TextPreview text={source} partial scopeToken={token} /></section>
      <section aria-label="right"><TextPreview text={source} partial scopeToken={rightToken} /></section></>
    act(() => mounted?.root.render(panes(leftToken)))
    const left = container.querySelector<HTMLElement>('[aria-label="left"]')!
    const right = container.querySelector<HTMLElement>('[aria-label="right"]')!
    expect(field(left).id).not.toBe(field(right).id)
    for (const pane of [left, right]) {
      expect(pane.querySelector<HTMLLabelElement>('.text-preview-field > label')?.htmlFor).toBe(field(pane).id)
    }
    await query(left, 'old')
    expect(right.querySelectorAll('mark')).toHaveLength(0)
    await query(right, 'new')
    const next = [...right.querySelectorAll('button')].find((button) => button.textContent?.trim() === '下一处')!
    act(() => next.click())
    expect(active(left)).toBe(0)
    expect(active(right)).toBe(1)
    act(() => mounted?.root.render(panes({})))
    expect(field(left).value).toBe('')
    expect(left.querySelectorAll('mark')).toHaveLength(0)
    expect(field(right).value).toBe('new')
    expect(active(right)).toBe(1)
    expect(right.querySelector('pre')?.textContent).toBe(source)
  })
})
