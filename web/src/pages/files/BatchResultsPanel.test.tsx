import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BatchResultsPanel } from './BatchResultsPanel'
import type { BatchReceipt } from './batchResults'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { root: Root; container: HTMLDivElement } | undefined
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
})

function render(receipt: BatchReceipt, busy = false) {
  const callbacks = { onSelectFailed: vi.fn(), onRefresh: vi.fn(), onClose: vi.fn() }
  const container = document.createElement('div')
  document.body.append(container)
  mounted = { container, root: createRoot(container) }
  act(() => mounted?.root.render(<BatchResultsPanel receipt={receipt} busy={busy} {...callbacks} />))
  return { container, ...callbacks }
}

function button(container: HTMLElement, text: string): HTMLButtonElement {
  const result = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === text)
  if (!result) throw new Error(`missing ${text}`)
  return result
}

describe('batch receipt presentation', () => {
  it('shows every original Key and failure beyond the first three as text', () => {
    const keys = [' 中文 +%2F?#.txt ', '<img src=x onerror=alert(1)>', '__proto__', 'fourth', 'fifth']
    const { container } = render({ operation: 'delete', keys,
      rows: keys.map((key, index) => ({ key, status: 'failed', message: `失败原因 ${index}` })) })
    expect([...container.querySelectorAll('.batch-result-key')].map((item) => item.textContent)).toEqual(keys)
    expect(container.querySelectorAll('.batch-result-row')).toHaveLength(5)
    expect(container.textContent).toContain('失败原因 4')
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[role="status"]')?.textContent).toContain('服务端报告失败 5 个')
  })

  it('separates unknown outcomes and preserves the exact submitted tag collection', () => {
    const { container, onSelectFailed, onRefresh, onClose } = render({
      operation: 'tag', keys: ['ok', 'denied', 'unknown'], tags: { purpose: ' 首行\n中文 +%2F ' },
      rows: [{ key: 'ok', status: 'success' }, { key: 'denied', status: 'failed', message: '权限拒绝' },
        { key: 'unknown', status: 'unknown', message: '请核对' }],
    })
    const summary = container.querySelector('[role="status"]')?.textContent
    expect(summary).toContain('已确认成功 1 个')
    expect(summary).toContain('服务端报告失败 1 个')
    expect(summary).toContain('结果未确认 1 个')
    expect(JSON.parse(container.querySelector('pre')!.textContent!)).toEqual({ purpose: ' 首行\n中文 +%2F ' })
    expect(container.textContent).toContain('请求可能已经生效')
    expect(container.textContent).toContain('列表刷新本身不能确认标签内容')
    expect(onSelectFailed).not.toHaveBeenCalled()
    expect(onRefresh).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('only invokes the explicit local selection, read-only refresh or close callback', () => {
    const { container, onSelectFailed, onRefresh, onClose } = render({ operation: 'delete', keys: ['denied'],
      rows: [{ key: 'denied', status: 'failed', message: '拒绝' }] })
    act(() => button(container, '选择服务端报告失败项').click())
    expect(onSelectFailed).toHaveBeenCalledTimes(1)
    expect(onRefresh).not.toHaveBeenCalled()
    act(() => button(container, '刷新列表核对').click())
    expect(onRefresh).toHaveBeenCalledTimes(1)
    act(() => button(container, '关闭结果').click())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])('never offers unknown or success rows as reported failures (busy=%s)', (busy) => {
    const { container, onSelectFailed, onRefresh, onClose } = render({ operation: 'delete', keys: ['ok', 'unknown'],
      rows: [{ key: 'ok', status: 'success' }, { key: 'unknown', status: 'unknown' }] }, busy)
    expect(button(container, '选择服务端报告失败项').disabled).toBe(true)
    expect(button(container, '刷新列表核对').disabled).toBe(busy)
    expect(button(container, '关闭结果').disabled).toBe(busy)
    act(() => button(container, '选择服务端报告失败项').click())
    expect(onSelectFailed).not.toHaveBeenCalled()
    expect(onRefresh).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})
