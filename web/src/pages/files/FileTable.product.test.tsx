import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FilePage, VaultObject } from '../../api/vault'
import { FileTable } from './FileTable'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const literalKey = ' team/资料 +%20?#/ report.pdf '
const object: VaultObject = {
  bucket: 'default', key: literalKey, size: 1536, etag: 'opaque-etag', backend: 'local',
  content_type: 'application/pdf', created_at: '2026-11-01T10:15:30Z', updated_at: '2026-11-01T10:15:30.123Z',
}
type Props = React.ComponentProps<typeof FileTable>
let mounted: { container: HTMLDivElement; root: Root } | undefined

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

function mount(overrides: Partial<Props> = {}) {
  const props: Props = {
    page: { objects: [object], has_more: false }, deleted: false, selected: new Set(), busy: false, loadingMore: false,
    select: vi.fn(), open: vi.fn(), download: vi.fn(), share: vi.fn(), remove: vi.fn(), restore: vi.fn(), loadMore: vi.fn(), reload: vi.fn(),
    ...overrides,
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { container, root }
  act(() => root.render(<FileTable {...props} />))
  return { container, props }
}

function buttons(container: HTMLElement, label: string): HTMLButtonElement[] {
  return [...container.querySelectorAll('button')].filter((element) => element.textContent?.trim() === label)
}

async function click(container: HTMLElement, label: string): Promise<void> {
  const targets = buttons(container, label)
  expect(targets).toHaveLength(1)
  await act(async () => targets[0].click())
}

describe('file list product workflow', () => {
  it('keeps the entire literal Key visible and opens that exact object from its primary identity', async () => {
    const { container, props } = mount()
    const strong = container.querySelector('tbody tr strong')
    expect(strong?.textContent).toBe(literalKey)
    const keyButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.getAttribute('aria-label') === `打开 ${literalKey}`)
    expect(keyButton?.title).toBe(literalKey)
    await act(async () => keyButton?.click())
    expect(props.open).toHaveBeenCalledExactlyOnceWith(literalKey)
    expect(container.querySelector('.file-type-cell')?.textContent).toBe('PDF 文档')
    expect(container.querySelector('.file-type-cell')?.getAttribute('title')).toBe('application/pdf')
    expect(container.querySelector('.file-size-cell')?.textContent).toBe('1.5 KiB')
    expect(container.querySelector('.file-size-cell')?.getAttribute('title')).toBe('1,536 字节')
    expect(container.querySelector('time')?.dateTime).toBe('2026-11-01T10:15:30.123Z')
    expect(container.querySelector('time')?.title).toContain('2026-11-01T10:15:30.123Z')
  })

  it('uses one row and one action for either layout and retains exact download/share/delete behavior', async () => {
    const { container, props } = mount()
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1)
    await click(container, '详情')
    await click(container, '下载')
    await click(container, '分享')
    expect(props.open).toHaveBeenCalledExactlyOnceWith(literalKey)
    expect(props.download).toHaveBeenCalledExactlyOnceWith(object)
    expect(props.share).toHaveBeenCalledExactlyOnceWith(object)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await click(container, '删除')
    expect(confirm).toHaveBeenCalledWith(`软删除 ${literalKey}？`)
    expect(props.remove).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await click(container, '删除')
    expect(props.remove).toHaveBeenCalledExactlyOnceWith(literalKey)
  })

  it('keeps selection scoped to loaded rows and communicates the selected row', async () => {
    const { container, props } = mount({ selected: new Set([literalKey, 'not-loaded.txt']) })
    expect(container.querySelector('tbody tr')?.getAttribute('aria-selected')).toBe('true')
    const all = container.querySelector<HTMLInputElement>('[aria-label="选择已加载对象"]')!
    const row = [...container.querySelectorAll<HTMLInputElement>('input')].find((input) => input.getAttribute('aria-label') === `选择 ${literalKey}`)!
    expect(all.checked).toBe(true)
    await act(async () => all.click())
    expect(props.select).toHaveBeenLastCalledWith([literalKey], false)
    await act(async () => row.click())
    expect(props.select).toHaveBeenLastCalledWith([literalKey], false)
  })

  it('always reports loaded results and offers a read-only refresh after the final page', async () => {
    const { container, props } = mount()
    expect(container.querySelector('[role="status"]')?.textContent).toBe('已加载 1 个匹配文件（本次列表已加载完毕）')
    expect(buttons(container, '加载更多')).toHaveLength(0)
    await click(container, '刷新列表')
    expect(props.reload).toHaveBeenCalledTimes(1)
    for (const callback of [props.open, props.download, props.share, props.remove, props.restore, props.loadMore]) expect(callback).not.toHaveBeenCalled()
  })

  it('retains the existing cursor continuation and reload choices', async () => {
    const { container, props } = mount({ page: { objects: [object], has_more: true, next_marker: 'opaque cursor' } })
    expect(container.textContent).toContain('仍有页面未加载')
    await click(container, '加载更多')
    expect(props.loadMore).toHaveBeenCalledTimes(1)
    expect(props.reload).not.toHaveBeenCalled()
  })

  it.each([true, false])('disables refresh and load-more during busy/loading: %s', (busy) => {
    const { container } = mount({ busy, loadingMore: !busy, page: { objects: [object], has_more: true, next_marker: 'next' } })
    expect(buttons(container, '刷新列表')[0].disabled).toBe(true)
    expect(buttons(container, '加载更多')[0].disabled).toBe(true)
  })

  it('keeps the recycle row focused on restoration', async () => {
    const { container, props } = mount({ deleted: true })
    await click(container, '恢复')
    expect(props.restore).toHaveBeenCalledExactlyOnceWith(literalKey)
    for (const label of ['下载', '分享', '删除']) expect(buttons(container, label)).toHaveLength(0)
  })
})

describe('file list empty and incomplete states', () => {
  it.each([
    [false, { objects: [], has_more: false }, '没有匹配文件'],
    [true, { objects: [], has_more: false }, '回收站为空'],
    [false, { objects: [], has_more: true, next_marker: 'next' }, '已加载页面中暂无匹配文件'],
    [true, { objects: [], has_more: true, next_marker: 'next' }, '已加载页面中暂无匹配文件'],
    [false, { objects: [], has_more: true }, '列表尚未加载完整'],
  ] satisfies Array<[boolean, FilePage, string]>)('describes the actual loaded scope (recycle=%s)', (deleted, page, message) => {
    const { container } = mount({ deleted, page })
    expect(container.querySelector('.empty-cell')?.textContent).toContain(message)
    expect(container.textContent).toContain('已加载 0 个匹配文件')
    if (page.has_more) {
      expect(container.textContent).not.toContain('回收站为空')
      expect(container.textContent).not.toContain('没有匹配文件')
    }
  })

  it('offers the original full reload action when a continuation cursor is unavailable', async () => {
    const { container, props } = mount({ page: { objects: [], has_more: true } })
    expect(container.textContent).toContain('后续页面游标不可用')
    expect(buttons(container, '加载更多')).toHaveLength(0)
    await click(container, '重新加载')
    expect(props.reload).toHaveBeenCalledTimes(1)
  })
})
