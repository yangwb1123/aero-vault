import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VaultObject } from '../../api/vault'
import type { FileSortMode } from './fileSort'
import { FileTable } from './FileTable'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
type Props = React.ComponentProps<typeof FileTable>
let mounted: { container: HTMLDivElement; root: Root } | undefined
const literal = ' 资料%2F+?# .txt '
const object = (key: string, size: number, updated_at = '2026-11-16T10:00:00Z'): VaultObject => ({
  bucket: 'default', key, size, etag: 'etag', backend: 'local', created_at: updated_at, updated_at,
})
const objects = [object('z.txt', 10), object(literal, 3), object('b.txt', 10)]

function props(overrides: Partial<Props> = {}): Props {
  return { page: { objects, has_more: true, next_marker: 'opaque%2F+?# cursor' }, deleted: false,
    selected: new Set(), busy: false, loadingMore: false, select: vi.fn(), open: vi.fn(), download: vi.fn(),
    share: vi.fn(), remove: vi.fn(), restore: vi.fn(), loadMore: vi.fn(), reload: vi.fn(), ...overrides }
}

function render(value: Props): HTMLElement {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  act(() => mounted?.root.render(<FileTable {...value} />))
  return mounted.container
}

function order(container: HTMLElement): Array<string | null> {
  return [...container.querySelectorAll('tbody tr strong')].map((node) => node.textContent)
}

function control(container: HTMLElement): HTMLSelectElement {
  const select = container.querySelector<HTMLSelectElement>('select[aria-label="已加载文件排序"]')
  if (!select) throw new Error('missing loaded-file sorting control')
  return select
}

async function sort(container: HTMLElement, mode: FileSortMode): Promise<void> {
  await act(async () => {
    control(container).value = mode
    control(container).dispatchEvent(new Event('change', { bubbles: true }))
  })
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((node) => node.textContent?.trim() === label)
  if (!found) throw new Error(`missing ${label}`)
  return found
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

describe('loaded file ordering', () => {
  it('preserves server order by default, derives sorting without actions, then restores the untouched input order', async () => {
    const value = props()
    Object.freeze(value.page.objects)
    const original = [...value.page.objects]
    const storage = vi.spyOn(Storage.prototype, 'setItem')
    const container = render(value)
    expect(control(container).value).toBe('server')
    expect(order(container)).toEqual(original.map((item) => item.key))
    await sort(container, 'key-asc')
    expect(order(container)).toEqual([literal, 'b.txt', 'z.txt'])
    await sort(container, 'key-desc')
    expect(order(container)).toEqual(['z.txt', 'b.txt', literal])
    await sort(container, 'size-desc')
    expect(order(container)).toEqual(['z.txt', 'b.txt', literal])
    await sort(container, 'server')
    expect(order(container)).toEqual(original.map((item) => item.key))
    expect(value.page.objects).toEqual(original)
    expect(value.page.next_marker).toBe('opaque%2F+?# cursor')
    for (const callback of [value.loadMore, value.reload, value.select, value.open, value.download, value.share, value.remove]) expect(callback).not.toHaveBeenCalled()
    expect(storage).not.toHaveBeenCalled()
  })

  it('reorders all appended objects under the active mode while preserving ties in merged server order', async () => {
    const value = props()
    const container = render(value)
    await sort(container, 'size-desc')
    const appended = [...objects, object('largest.txt', 50), object('tie.txt', 10)]
    render({ ...value, page: { ...value.page, objects: appended } })
    expect(control(container).value).toBe('size-desc')
    expect(order(container)).toEqual(['largest.txt', 'z.txt', 'b.txt', 'tie.txt', literal])
    await sort(container, 'server')
    expect(order(container)).toEqual(appended.map((item) => item.key))
  })

  it('keeps selection by literal Key and select-all limited to the original loaded set', async () => {
    const selected = new Set([literal, 'not-loaded.txt'])
    const value = props({ selected })
    const container = render(value)
    await sort(container, 'key-asc')
    expect(container.querySelector('tbody tr')?.getAttribute('aria-selected')).toBe('true')
    expect(value.select).not.toHaveBeenCalled()
    const all = container.querySelector<HTMLInputElement>('input[aria-label="选择已加载对象"]')!
    await act(async () => all.click())
    expect(value.select).toHaveBeenCalledExactlyOnceWith(objects.map((item) => item.key), true)
    expect(selected).toEqual(new Set([literal, 'not-loaded.txt']))
  })

  it('keeps exact object identity and existing action confirmation after row reordering', async () => {
    const value = props()
    const container = render(value)
    await sort(container, 'key-asc')
    const row = container.querySelector<HTMLElement>('tbody tr')!
    expect(row.querySelector('strong')?.textContent).toBe(literal)
    await act(async () => row.querySelector<HTMLButtonElement>('.file-key')!.click())
    await act(async () => button(row, '下载').click())
    await act(async () => button(row, '分享').click())
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await act(async () => button(row, '删除').click())
    expect(value.open).toHaveBeenCalledExactlyOnceWith(literal)
    expect(value.download).toHaveBeenCalledExactlyOnceWith(objects[1])
    expect(value.share).toHaveBeenCalledExactlyOnceWith(objects[1])
    expect(confirm).toHaveBeenCalledExactlyOnceWith(`软删除 ${literal}？`)
    expect(value.remove).toHaveBeenCalledExactlyOnceWith(literal)
  })

  it('resets independent table state across scope tokens including A to B to A', async () => {
    const first = {}
    const second = {}
    const value = props({ scopeToken: first })
    const container = render(value)
    await sort(container, 'key-asc')
    render({ ...value, scopeToken: second })
    expect(control(container).value).toBe('server')
    expect(order(container)).toEqual(objects.map((item) => item.key))
    await sort(container, 'key-desc')
    render(value)
    expect(control(container).value).toBe('server')
    expect(order(container)).toEqual(objects.map((item) => item.key))
    expect(container.innerHTML).not.toContain('[object Object]')
  })

  it.each([{ busy: true }, { loadingMore: true }])('disables sorting while the list is busy: %j', (state) => {
    const container = render(props(state))
    expect(control(container).disabled).toBe(true)
  })

  it('also orders recycle rows while retaining the exact restoration target', async () => {
    const value = props({ deleted: true })
    const container = render(value)
    await sort(container, 'size-asc')
    const row = container.querySelector<HTMLElement>('tbody tr')!
    expect(row.querySelector('strong')?.textContent).toBe(literal)
    await act(async () => button(row, '恢复').click())
    expect(value.restore).toHaveBeenCalledExactlyOnceWith(literal)
    expect([...row.querySelectorAll('button')].map((node) => node.textContent?.trim())).not.toContain('删除')
  })
})
