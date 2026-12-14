import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TextPreview } from './TextPreview'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined
const scope = {}
const source = '<script>literal only</script>\n  😀 .*[+] é e\u0301 .*[+]\nAbc abc  '
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
let scroll: ReturnType<typeof vi.fn>

beforeEach(() => {
  scroll = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll })
})
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  vi.restoreAllMocks()
})

function render(text = source, partial = true): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<TextPreview text={text} partial={partial} scopeToken={scope} />))
  return mounted.container
}
function input(container: HTMLElement): HTMLInputElement {
  return container.querySelector<HTMLInputElement>('input[aria-label="在已加载预览中查找"]')!
}
function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((node) => node.textContent?.trim() === label)
  if (!found) throw new Error(`missing ${label}`)
  return found
}
async function query(container: HTMLElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input(container), value)
    input(container).dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function click(container: HTMLElement, label: string): Promise<void> {
  await act(async () => button(container, label).click())
}
function active(container: HTMLElement): number {
  return [...container.querySelectorAll('mark')].findIndex((mark) => mark.getAttribute('aria-current') === 'true')
}

describe('already loaded text preview search', () => {
  it('starts without highlights and retains the exact escaped text and partial boundary', () => {
    const container = render()
    expect(container.querySelector('pre.object-preview-text')?.textContent).toBe(source)
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelectorAll('mark')).toHaveLength(0)
    expect(input(container).value).toBe('')
    expect(container.querySelector<HTMLLabelElement>('.text-preview-field > label')?.htmlFor).toBe(input(container).id)
    expect(container.querySelectorAll('label label')).toHaveLength(0)
    for (const label of ['上一处', '下一处', '清空查找']) expect(button(container, label).disabled).toBe(true)
    expect(container.textContent).toContain('仅查找当前已加载的文本')
    expect(container.textContent).toContain('此预览仅包含文件片段')
  })

  it.each([
    ['.*[+]', 2], ['  ', 2], ['😀', 1], ['é', 1], ['e\u0301', 1], ['Abc', 1],
  ])('matches literal %j without trimming, normalizing or interpreting regex', async (value, count) => {
    const container = render()
    await query(container, value)
    expect([...container.querySelectorAll('mark')].map((node) => node.textContent)).toEqual(Array(count).fill(value))
    expect(container.querySelector('pre')?.textContent).toBe(source)
    expect(container.querySelector('script')).toBeNull()
    expect(active(container)).toBe(0)
    expect(container.querySelector('[role="status"]')?.textContent).toContain(`第 1 / ${count}`)
  })

  it('reports no matches case-sensitively and clearing restores the original unmarked text', async () => {
    const container = render()
    await query(container, 'ABC')
    expect(container.textContent).toContain('已加载预览中没有匹配')
    expect(container.querySelectorAll('mark')).toHaveLength(0)
    expect(button(container, '上一处').disabled).toBe(true)
    expect(button(container, '下一处').disabled).toBe(true)
    expect(button(container, '清空查找').disabled).toBe(false)
    await query(container, '.*[+]')
    await click(container, '下一处')
    expect(active(container)).toBe(1)
    await click(container, '清空查找')
    expect(input(container).value).toBe('')
    expect(container.querySelectorAll('mark')).toHaveLength(0)
    expect(container.querySelector('pre')?.textContent).toBe(source)
    await query(container, '.*[+]')
    expect(active(container)).toBe(0)
  })

  it('cycles active matches with buttons and local Enter while scrolling without taking focus or sending requests', async () => {
    const network = vi.spyOn(window, 'fetch').mockRejectedValue(new Error('unexpected preview search request'))
    const container = render('echo\necho echo', false)
    act(() => input(container).focus())
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    await query(container, 'echo')
    expect(active(container)).toBe(0)
    await click(container, '上一处')
    expect(active(container)).toBe(2)
    await click(container, '下一处')
    expect(active(container)).toBe(0)
    await click(container, '下一处')
    expect(active(container)).toBe(1)
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    await act(async () => { input(container).dispatchEvent(enter) })
    expect(enter.defaultPrevented).toBe(true)
    expect(active(container)).toBe(2)
    await act(async () => { input(container).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })) })
    expect(active(container)).toBe(1)
    expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest', inline: 'nearest' })
    expect(document.activeElement).toBe(input(container))
    expect(focus).not.toHaveBeenCalled()
    expect(network).not.toHaveBeenCalled()
    expect(container.querySelector('pre')?.textContent).toBe('echo\necho echo')
  })

  it('caps rendered highlights at 200 and labels additional matches without presenting a total count', async () => {
    const text = 'x '.repeat(205)
    const container = render(text)
    await query(container, 'x')
    expect(container.querySelectorAll('mark')).toHaveLength(200)
    expect(container.querySelector('[role="status"]')?.textContent).toContain('还有更多匹配，仅显示前 200 处')
    expect(container.querySelector('[role="status"]')?.textContent).not.toContain('205')
    await click(container, '上一处')
    expect(active(container)).toBe(199)
    expect(container.querySelector('[role="status"]')?.textContent).toContain('第 200 / 200')
    expect(container.querySelector('pre')?.textContent).toBe(text)
  })

  it.each([
    { isComposing: true, keyCode: 0, shiftKey: false },
    { isComposing: true, keyCode: 0, shiftKey: true },
    { isComposing: false, keyCode: 229, shiftKey: false },
    { isComposing: false, keyCode: 229, shiftKey: true },
  ])('leaves IME Enter untouched without moving the active match: %j', async (keyboard) => {
    const container = render('匹配 匹配')
    await query(container, '匹配')
    scroll.mockClear()
    const event = new KeyboardEvent('keydown', { key: 'Enter', isComposing: keyboard.isComposing,
      shiftKey: keyboard.shiftKey, bubbles: true, cancelable: true })
    Object.defineProperty(event, 'keyCode', { value: keyboard.keyCode })
    await act(async () => { input(container).dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(false)
    expect(active(container)).toBe(0)
    expect(scroll).not.toHaveBeenCalled()
  })

  it('keeps the empty-file placeholder without searching the placeholder as file contents', async () => {
    const container = render('', false)
    expect(container.querySelector('pre')?.textContent).toBe('（空文件）')
    await query(container, '空文件')
    expect(container.querySelectorAll('mark')).toHaveLength(0)
    expect(container.textContent).toContain('已加载预览中没有匹配')
    expect(button(container, '下一处').disabled).toBe(true)
  })
})
