import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FolderUploadPicker } from './FolderUploadPicker'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const originalDirectory = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'webkitdirectory')
let mounted: { container: HTMLDivElement; root: Root } | undefined

beforeEach(() => Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', {
  configurable: true, get(this: HTMLInputElement) { return this.hasAttribute('webkitdirectory') },
}))
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  if (originalDirectory) Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', originalDirectory)
  else Reflect.deleteProperty(HTMLInputElement.prototype, 'webkitdirectory')
  vi.restoreAllMocks()
})

function render(onSelect: (files: ArrayLike<File>) => void, scopeToken = {}, disabled = false): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<FolderUploadPicker disabled={disabled} scopeToken={scopeToken} onSelect={onSelect} />))
  return mounted.container
}
function input(container: HTMLElement): HTMLInputElement {
  return container.querySelector<HTMLInputElement>('input[data-folder-upload-input]')!
}
function button(container: HTMLElement): HTMLButtonElement {
  return container.querySelector<HTMLButtonElement>('button')!
}
async function select(container: HTMLElement, files: ArrayLike<File>): Promise<void> {
  Object.defineProperty(input(container), 'files', { configurable: true, value: files })
  await act(async () => { input(container).dispatchEvent(new Event('change', { bubbles: true })) })
}

describe('explicit folder selection control', () => {
  it('detects support, opens the native directory input accessibly and consumes FileList before resetting it', async () => {
    let consumed: File[] = []
    const onSelect = vi.fn((files: ArrayLike<File>) => {
      expect(input(container).value).toBe('native-selection')
      consumed = Array.from(files)
    })
    const container = render(onSelect)
    expect(input(container).hasAttribute('webkitdirectory')).toBe(true)
    expect(input(container).multiple).toBe(true)
    expect(input(container).hidden).toBe(true)
    expect(button(container).textContent).toBe('选择文件夹')
    expect(button(container).getAttribute('aria-controls')).toBe(input(container).id)
    expect(document.getElementById(button(container).getAttribute('aria-describedby')!)?.textContent).toContain('空文件夹不会加入队列')
    const open = vi.spyOn(input(container), 'click').mockImplementation(() => undefined)
    act(() => button(container).click())
    expect(open).toHaveBeenCalledTimes(1)
    expect(onSelect).not.toHaveBeenCalled()
    const file = new File(['original contents'], 'one.txt')
    const files = { 0: file, length: 1 }
    Object.defineProperty(input(container), 'value', { configurable: true, writable: true, value: 'native-selection' })
    await select(container, files)
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(files)
    expect(consumed).toEqual([file])
    expect(input(container).value).toBe('')
  })

  it('keeps an unsupported browser on the ordinary picker path instead of opening a flat substitute', () => {
    Reflect.deleteProperty(HTMLInputElement.prototype, 'webkitdirectory')
    const onSelect = vi.fn()
    const container = render(onSelect)
    expect(button(container).disabled).toBe(true)
    expect(input(container).hasAttribute('webkitdirectory')).toBe(false)
    expect(container.textContent).toContain('使用上方普通文件选择或拖拽')
    act(() => button(container).click())
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('does not accept a synthetic selection while disabled and delegates empty selections when idle', async () => {
    const onSelect = vi.fn()
    const token = {}
    const container = render(onSelect, token, true)
    expect(button(container).disabled).toBe(true)
    expect(input(container).disabled).toBe(true)
    await select(container, [new File(['bytes'], 'one.txt')])
    expect(onSelect).not.toHaveBeenCalled()
    render(onSelect, token)
    await select(container, [])
    expect(onSelect).toHaveBeenCalledExactlyOnceWith([])
    expect(input(container).value).toBe('')
  })

  it('drops an old open-picker selection after scope A to B to A while allowing a fresh native selection', async () => {
    const first = {}
    const second = {}
    const previous = vi.fn()
    const current = vi.fn()
    const container = render(previous, first)
    const open = vi.spyOn(input(container), 'click').mockImplementation(() => undefined)
    act(() => button(container).click())
    render(vi.fn(), second)
    render(current, first)
    await select(container, [new File(['old'], 'old.txt')])
    expect(previous).not.toHaveBeenCalled()
    expect(current).not.toHaveBeenCalled()
    act(() => button(container).click())
    const next = new File(['new'], 'new.txt')
    await select(container, [next])
    expect(open).toHaveBeenCalledTimes(2)
    expect(current).toHaveBeenCalledExactlyOnceWith([next])
  })
})
