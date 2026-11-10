import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VaultClient } from '../../api/vault'
import { MetadataPanel } from './MetadataPanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { root: Root; container: HTMLDivElement } | undefined

function clientFor() {
  return { getTags: vi.fn(async (_key: string) => ({ owner: 'alice' })),
    getMetadata: vi.fn(async (_key: string) => ({ note: 'original' })),
    putTags: vi.fn(async (_key: string, _value: Record<string, string>): Promise<void> => undefined),
    putMetadata: vi.fn(async (_key: string, _value: Record<string, string>): Promise<void> => undefined) }
}

async function render(client: ReturnType<typeof clientFor>, key = ' docs/资料%2F+?#.txt ', report = vi.fn(), strict = false) {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { root: createRoot(container), container }
  }
  const node = <MetadataPanel client={client as unknown as VaultClient} objectKey={key} onEditStateChange={report} />
  await act(async () => { mounted?.root.render(strict ? <React.StrictMode>{node}</React.StrictMode> : node) })
  return mounted.container
}

function editor(container: HTMLElement, label: string) {
  const found = container.querySelector<HTMLElement>(`section[aria-label="${label}编辑器"]`)
  if (!found) throw new Error(`missing ${label} editor`)
  return found
}

function button(container: HTMLElement, label: string) {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!found) throw new Error(`missing ${label}`)
  return found
}

async function click(container: HTMLElement, label: string) {
  await act(async () => { button(container, label).click() })
}

async function edit(container: HTMLElement, label: string, value: string) {
  const input = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!
  await act(async () => {
    const prototype = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((accept) => { resolve = accept })
  return { promise, resolve }
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

describe('visual metadata replacement', () => {
  it('loads literal targets only once per table and requires a reviewed confirmation before a write', async () => {
    const client = clientFor()
    const report = vi.fn()
    const container = await render(client, ' docs/资料%2F+?#.txt ', report)
    expect(client.getTags).toHaveBeenCalledExactlyOnceWith(' docs/资料%2F+?#.txt ')
    expect(client.getMetadata).toHaveBeenCalledExactlyOnceWith(' docs/资料%2F+?#.txt ')
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
    expect(button(editor(container, '标签'), '保存标签').disabled).toBe(true)
    await edit(container, '标签值 1', ' bob 🔐 ')
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: false })
    await click(container, '保存标签')
    expect(container.textContent).toContain('新增 0 项 · 修改 1 项 · 删除 0 项')
    expect(client.putTags).not.toHaveBeenCalled()
    await click(container, '取消保存标签')
    expect(client.putTags).not.toHaveBeenCalled()
    await click(container, '保存标签')
    await edit(container, '标签值 1', 'replacement')
    expect(container.querySelector('[aria-label="标签保存确认"]')).toBeNull()
    expect(client.putTags).not.toHaveBeenCalled()
  })

  it('saves one frozen map once, uses authoritative readback, and keeps the other table draft', async () => {
    const client = clientFor()
    client.getTags.mockResolvedValueOnce({ owner: 'alice' }).mockResolvedValue({ owner: 'server-result' })
    const report = vi.fn()
    const container = await render(client, 'same.txt', report)
    await edit(container, '元数据值 1', 'unsaved other table')
    await edit(container, '标签值 1', 'bob')
    await click(container, '保存标签')
    await act(async () => { button(container, '确认保存标签').click(); button(container, '确认保存标签').click() })
    expect(client.putTags).toHaveBeenCalledExactlyOnceWith('same.txt', { owner: 'bob' })
    expect(client.getTags).toHaveBeenCalledTimes(2)
    expect(client.getMetadata).toHaveBeenCalledTimes(1)
    expect(container.querySelector<HTMLInputElement>('[aria-label="标签值 1"]')?.value).toBe('server-result')
    expect(container.querySelector<HTMLInputElement>('[aria-label="元数据值 1"]')?.value).toBe('unsaved other table')
    expect(container.textContent).toContain('服务端最新结果与提交内容不同')
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: false })
    act(() => mounted?.root.unmount())
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
    mounted?.container.remove()
    mounted = undefined
  })

  it('supports literal empty and prototype keys and rejects duplicate rows before confirmation', async () => {
    const client = clientFor()
    const container = await render(client)
    await click(container, '添加标签键值')
    await edit(container, '标签键 2', 'owner')
    await click(container, '保存标签')
    expect(container.textContent).toContain('重复键')
    expect(client.putTags).not.toHaveBeenCalled()
    await edit(container, '标签键 2', '__proto__')
    await edit(container, '标签值 2', ' own value ')
    await click(container, '添加标签键值')
    await click(container, '保存标签')
    await click(container, '确认保存标签')
    const value = client.putTags.mock.calls[0][1]
    expect(Object.prototype.hasOwnProperty.call(value, '__proto__')).toBe(true)
    expect(value.__proto__).toBe(' own value ')
    expect(Object.prototype.hasOwnProperty.call(value, '')).toBe(true)
    expect(value['']).toBe('')
  })

  it('requires an explicit clear confirmation and does not save when it is cancelled', async () => {
    const client = clientFor()
    const container = await render(client)
    await click(editor(container, '元数据'), '删除此行')
    await click(container, '保存元数据')
    expect(container.textContent).toContain('本次将清空全部元数据用户键值')
    expect(container.textContent).toContain('删除 1 项')
    await click(container, '取消保存元数据')
    expect(client.putMetadata).not.toHaveBeenCalled()
  })

  it('shows exact old and new values in the reviewed diff without issuing a write', async () => {
    const client = clientFor()
    client.getTags.mockResolvedValue({ owner: ' before\n🔐 ', remove: '' } as { owner: string })
    const container = await render(client)
    const next = ' after\n 资料 '.repeat(80)
    await edit(container, '标签值 1', next)
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="删除标签行 2"]')!.click() })
    await click(container, '添加标签键值')
    await click(container, '保存标签')
    const confirmation = container.querySelector<HTMLElement>('[aria-label="标签保存确认"]')!
    const rows = [...confirmation.querySelectorAll<HTMLElement>('.record-change')]
    const changed = rows.find((item) => item.querySelector('code')?.textContent === 'owner')!
    const added = rows.find((item) => item.querySelector('code')?.textContent === '（空键）')!
    const removed = rows.find((item) => item.querySelector('code')?.textContent === 'remove')!
    expect(changed.querySelector('[aria-label="修改前值"]')?.textContent).toBe(' before\n🔐 ')
    expect(changed.querySelector('[aria-label="修改后值"]')?.textContent).toBe(next)
    expect(changed.querySelector('[aria-label="修改后值"]')?.getAttribute('tabindex')).toBe('0')
    expect(added.querySelectorAll('pre')).toHaveLength(1)
    expect(added.querySelector('[aria-label="新增值"]')?.textContent).toBe('（空值）')
    expect(removed.querySelectorAll('pre')).toHaveLength(1)
    expect(removed.querySelector('[aria-label="删除前值"]')?.textContent).toBe('（空值）')
    expect(client.putTags).not.toHaveBeenCalled()
    expect(client.putMetadata).not.toHaveBeenCalled()
  })
})

describe('metadata writes and uncertain outcomes', () => {
  it('cancels a reviewed snapshot before a same-tick stale confirmation can submit it', async () => {
    const client = clientFor()
    const container = await render(client)
    await edit(container, '标签值 1', 'cancelled draft')
    await click(container, '保存标签')
    const staleConfirmation = button(container, '确认保存标签')
    await act(async () => {
      button(container, '取消保存标签').click()
      staleConfirmation.click()
    })
    expect(client.putTags).not.toHaveBeenCalled()
    expect(container.querySelector('[aria-label="标签保存确认"]')).toBeNull()
  })

  it('retains a failed draft without retry and requires a read before another write', async () => {
    const client = clientFor()
    client.putTags.mockRejectedValue(new Error('network lost'))
    const report = vi.fn()
    const container = await render(client, 'key', report)
    await edit(container, '标签值 1', 'kept draft')
    await click(container, '保存标签')
    await click(container, '确认保存标签')
    expect(container.textContent).toContain('服务端可能已生效')
    expect(container.querySelector<HTMLInputElement>('[aria-label="标签值 1"]')?.value).toBe('kept draft')
    expect(button(container, '保存标签').disabled).toBe(true)
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: true })
    await click(container, '保存标签')
    expect(client.putTags).toHaveBeenCalledTimes(1)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await click(container, '重新读取标签')
    expect(client.getTags).toHaveBeenCalledTimes(1)
  })

  it('distinguishes submitted-but-unread results and recovers with GET only', async () => {
    const client = clientFor()
    client.getTags.mockResolvedValueOnce({ owner: 'alice' }).mockRejectedValueOnce(new Error('readback unavailable'))
      .mockResolvedValue({ owner: 'readback' })
    const report = vi.fn()
    const container = await render(client, 'key', report)
    await edit(container, '标签值 1', 'submitted')
    await click(container, '保存标签')
    await click(container, '确认保存标签')
    expect(container.textContent).toContain('标签已提交，但重新读取失败')
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: true })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await click(container, '重新读取标签')
    expect(client.putTags).toHaveBeenCalledTimes(1)
    expect(client.getTags).toHaveBeenCalledTimes(3)
    expect(container.querySelector<HTMLInputElement>('[aria-label="标签值 1"]')?.value).toBe('readback')
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
  })

  it('invalidates a confirmation immediately when an input changes before the next React commit', async () => {
    const client = clientFor()
    const container = await render(client)
    await edit(container, '标签值 1', 'first')
    await click(container, '保存标签')
    const staleConfirmation = button(container, '确认保存标签')
    await act(async () => {
      const input = container.querySelector<HTMLTextAreaElement>('[aria-label="标签值 1"]')!
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(input, 'second')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      staleConfirmation.click()
    })
    expect(container.querySelector('[aria-label="标签保存确认"]')).toBeNull()
    expect(client.putTags).not.toHaveBeenCalled()
  })

  it('locks editing during a write and keeps pending true until its readback finishes', async () => {
    const write = deferred<void>()
    const readback = deferred<{ owner: string }>()
    const client = clientFor()
    client.putTags.mockImplementation(() => write.promise)
    client.getTags.mockResolvedValueOnce({ owner: 'alice' }).mockImplementation(() => readback.promise)
    const report = vi.fn()
    const container = await render(client, 'key', report)
    await edit(container, '标签值 1', 'bob')
    await click(container, '保存标签')
    await click(container, '确认保存标签')
    expect(container.querySelector('fieldset')?.disabled).toBe(true)
    expect(button(container, '重新读取标签').disabled).toBe(true)
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: true })
    await click(container, '保存标签')
    expect(client.putTags).toHaveBeenCalledTimes(1)
    await act(async () => { write.resolve(); await write.promise })
    expect(client.getTags).toHaveBeenCalledTimes(2)
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: true })
    await act(async () => { readback.resolve({ owner: 'bob' }); await readback.promise })
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
    expect(container.querySelector('fieldset')?.disabled).toBe(false)
  })

  it('replaces only the explicitly confirmed table with an empty map', async () => {
    const client = clientFor()
    client.getMetadata.mockResolvedValueOnce({ note: 'original' }).mockResolvedValue({} as { note: string })
    const container = await render(client, 'key')
    await click(editor(container, '元数据'), '删除此行')
    await click(container, '保存元数据')
    expect(client.putMetadata).not.toHaveBeenCalled()
    await click(container, '确认保存元数据')
    expect(client.putMetadata).toHaveBeenCalledExactlyOnceWith('key', {})
    expect(client.putTags).not.toHaveBeenCalled()
    expect(editor(container, '元数据').textContent).toContain('当前没有元数据键值')
  })
})

describe('metadata identity and lifetime boundaries', () => {
  it('ignores a late initial read after changing the object', async () => {
    const old = deferred<{ owner: string }>()
    const client = clientFor()
    client.getTags.mockImplementation((key) => key === 'A' ? old.promise : Promise.resolve({ owner: 'B' }))
    const report = vi.fn()
    const container = await render(client, 'A', report)
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
    await render(client, 'B', report)
    await act(async () => { old.resolve({ owner: 'late A' }); await old.promise })
    expect(container.querySelector<HTMLInputElement>('[aria-label="标签值 1"]')?.value).toBe('B')
    expect(container.textContent).not.toContain('late A')
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
  })

  it('does not read back or publish old save completion into a new client', async () => {
    const pending = deferred<void>()
    const oldClient = clientFor()
    oldClient.putTags.mockImplementation(() => pending.promise)
    const report = vi.fn()
    const container = await render(oldClient, 'same', report)
    await edit(container, '标签值 1', 'old draft')
    await click(container, '保存标签')
    await click(container, '确认保存标签')
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: true })
    const nextClient = clientFor()
    await render(nextClient, 'same', report)
    await act(async () => { pending.resolve(); await pending.promise })
    expect(oldClient.getTags).toHaveBeenCalledTimes(1)
    expect(nextClient.getTags).toHaveBeenCalledTimes(1)
    expect(container.querySelector<HTMLInputElement>('[aria-label="标签值 1"]')?.value).toBe('alice')
    expect(container.textContent).not.toContain('已提交')
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
  })

  it('survives StrictMode replay without writes or a pending-write warning', async () => {
    const client = clientFor()
    const report = vi.fn()
    const container = await render(client, 'key', report, true)
    expect(container.querySelector<HTMLInputElement>('[aria-label="标签值 1"]')?.value).toBe('alice')
    expect(client.putTags).not.toHaveBeenCalled()
    expect(client.putMetadata).not.toHaveBeenCalled()
    expect(report.mock.calls.every(([state]) => state.pending === false)).toBe(true)
  })
})
