import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VaultClient } from '../../api/vault'
import { registerNavigationGuard, runGuardedNavigation } from '../../navigationGuard'
import { MetadataPanel } from './MetadataPanel'
import type { RecordEditState } from './RecordEditor'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
type Title = '标签' | '元数据'
const titles = ['标签', '元数据'] as const
const literalKey = ' 资料/%2F+?#.txt '
let mounted: { root: Root; container: HTMLDivElement } | undefined
let unregisterGuard: (() => void) | undefined

function clientFor() {
  return {
    getTags: vi.fn<(key: string) => Promise<Record<string, string>>>(async () => ({ owner: 'alice' })),
    getMetadata: vi.fn<(key: string) => Promise<Record<string, string>>>(async () => ({ note: 'original' })),
    putTags: vi.fn<(key: string, value: Record<string, string>) => Promise<void>>(async () => undefined),
    putMetadata: vi.fn<(key: string, value: Record<string, string>) => Promise<void>>(async () => undefined),
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((accept, refuse) => { resolve = accept; reject = refuse })
  return { promise, resolve, reject }
}

async function render(client: ReturnType<typeof clientFor>, report = vi.fn<(state: RecordEditState) => void>()): Promise<HTMLElement> {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { root: createRoot(container), container }
  }
  await act(async () => mounted?.root.render(<MetadataPanel client={client as unknown as VaultClient}
    objectKey={literalKey} onEditStateChange={report} />))
  return mounted.container
}

function editor(container: HTMLElement, title: Title): HTMLElement {
  const found = container.querySelector<HTMLElement>(`section[aria-label="${title}编辑器"]`)
  if (!found) throw new Error(`missing editor ${title}`)
  return found
}

function maybeButton(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = maybeButton(container, label)
  if (!found) throw new Error(`missing button ${label}`)
  return found
}

function rows(container: HTMLElement, title: Title): [string, string][] {
  return [...editor(container, title).querySelectorAll('.record-field')].map((row) => [
    row.querySelector<HTMLInputElement>('input')!.value, row.querySelector<HTMLTextAreaElement>('textarea')!.value,
  ])
}

function requestCounts(client: ReturnType<typeof clientFor>): number[] {
  return [client.getTags.mock.calls.length, client.getMetadata.mock.calls.length,
    client.putTags.mock.calls.length, client.putMetadata.mock.calls.length]
}

async function click(container: HTMLElement, label: string): Promise<void> {
  await act(async () => button(container, label).click())
}

async function edit(container: HTMLElement, label: string, value: string): Promise<void> {
  await act(async () => {
    const field = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!
    const prototype = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => { vi.spyOn(window, 'confirm').mockReturnValue(true) })
afterEach(() => {
  unregisterGuard?.()
  unregisterGuard = undefined
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

describe('discarding one local record draft', () => {
  it('does not offer an enabled discard before a baseline, after a read failure or for a clean card', async () => {
    const initial = deferred<Record<string, string>>()
    const client = clientFor()
    client.getTags.mockImplementation(() => initial.promise)
    client.getMetadata.mockRejectedValue(new Error('initial read unavailable'))
    const container = await render(client)
    for (const title of titles) expect(maybeButton(container, `放弃${title}修改`)?.disabled ?? true).toBe(true)
    await act(async () => { initial.resolve({ owner: 'alice' }); await initial.promise })
    expect(button(container, '放弃标签修改').disabled).toBe(true)
    await click(container, '放弃标签修改')
    expect(window.confirm).not.toHaveBeenCalled()
    expect(requestCounts(client)).toEqual([1, 1, 0, 0])
  })

  it.each(titles)('keeps the %s draft and save confirmation when native discard confirmation is cancelled', async (title) => {
    const client = clientFor()
    const report = vi.fn<(state: RecordEditState) => void>()
    const container = await render(client, report)
    await edit(container, `${title}值 1`, '  kept draft\n资料 ')
    await click(container, `保存${title}`)
    const confirmation = container.querySelector(`[aria-label="${title}保存确认"]`)
    const before = requestCounts(client)
    vi.mocked(window.confirm).mockReturnValue(false)
    await click(container, `放弃${title}修改`)
    expect(window.confirm).toHaveBeenCalledExactlyOnceWith(`放弃尚未保存的${title}修改？编辑器将恢复到上次读取的内容。`)
    expect(rows(container, title)[0][1]).toBe('  kept draft\n资料 ')
    expect(container.querySelector(`[aria-label="${title}保存确认"]`)).toBe(confirmation)
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: false })
    expect(requestCounts(client)).toEqual(before)
  })

  it.each(titles)('restores the last-read %s keys, values and order without requests or normalization', async (title) => {
    const baseline = Object.fromEntries([['z', ''], ['', ' empty key '], ['__proto__', ' proto '],
      ['  key  ', '  value\n📦 '], ['constructor', 'last']])
    const client = clientFor()
    const read = title === '标签' ? client.getTags : client.getMetadata
    read.mockResolvedValue(baseline)
    const report = vi.fn<(state: RecordEditState) => void>()
    const container = await render(client, report)
    await edit(container, `${title}键 1`, 'renamed')
    await edit(container, `${title}值 2`, 'changed')
    await act(async () => editor(container, title).querySelector<HTMLButtonElement>(`[aria-label="删除${title}行 3"]`)!.click())
    await click(container, `添加${title}键值`)
    const before = requestCounts(client)
    await click(container, `放弃${title}修改`)
    expect(rows(container, title)).toEqual(Object.entries(baseline))
    expect(editor(container, title).textContent).toContain(`已放弃${title}修改，已恢复到上次读取的内容。`)
    expect(button(container, `保存${title}`).disabled).toBe(true)
    expect(button(container, `放弃${title}修改`).disabled).toBe(true)
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
    expect(requestCounts(client)).toEqual(before)
    expect(Object.keys(baseline)).toEqual(['z', '', '__proto__', '  key  ', 'constructor'])
  })

  it.each(titles)('restores an empty %s baseline rather than leaving the new row', async (title) => {
    const client = clientFor()
    ;(title === '标签' ? client.getTags : client.getMetadata).mockResolvedValue({})
    const report = vi.fn<(state: RecordEditState) => void>()
    const container = await render(client, report)
    await click(container, `添加${title}键值`)
    expect(rows(container, title)).toEqual([['', '']])
    expect(button(container, `放弃${title}修改`).disabled).toBe(false)
    await click(container, `放弃${title}修改`)
    expect(rows(container, title)).toEqual([])
    expect(editor(container, title).textContent).toContain(`当前没有${title}键值`)
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
    expect(requestCounts(client)).toEqual([1, 1, 0, 0])
  })

  it('invalidates a captured same-tick save confirmation synchronously when discarding', async () => {
    const client = clientFor()
    const container = await render(client)
    await edit(container, '标签值 1', 'never submit this draft')
    await click(container, '保存标签')
    const oldPrepare = button(container, '保存标签')
    const oldSave = button(container, '确认保存标签')
    await act(async () => { button(container, '放弃标签修改').click(); oldPrepare.click(); oldSave.click() })
    expect(rows(container, '标签')).toEqual([['owner', 'alice']])
    expect(container.querySelector('[aria-label="标签保存确认"]')).toBeNull()
    expect(requestCounts(client)).toEqual([1, 1, 0, 0])
  })
})

describe('independent card drafts and navigation protection', () => {
  it('keeps the other draft, confirmation and navigation guard until that card is also discarded', async () => {
    const client = clientFor()
    let risk: RecordEditState = { dirty: false, pending: false }
    const report = vi.fn((state: RecordEditState) => { risk = state })
    unregisterGuard = registerNavigationGuard(() => risk)
    const container = await render(client, report)
    await edit(container, '标签值 1', 'discard tag draft')
    await edit(container, '元数据值 1', 'keep metadata draft')
    await click(container, '保存标签')
    await click(container, '保存元数据')
    const otherConfirmation = container.querySelector('[aria-label="元数据保存确认"]')
    await click(container, '放弃标签修改')
    expect(rows(container, '标签')).toEqual([['owner', 'alice']])
    expect(container.querySelector('[aria-label="标签保存确认"]')).toBeNull()
    expect(rows(container, '元数据')).toEqual([['note', 'keep metadata draft']])
    expect(container.querySelector('[aria-label="元数据保存确认"]')).toBe(otherConfirmation)
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: false })
    vi.mocked(window.confirm).mockReturnValue(false)
    const navigate = vi.fn()
    expect(runGuardedNavigation(navigate)).toBe(false)
    expect(navigate).not.toHaveBeenCalled()
    expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining('有尚未保存的修改'))
    vi.mocked(window.confirm).mockReturnValue(true)
    await click(container, '放弃元数据修改')
    vi.mocked(window.confirm).mockClear()
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
    expect(runGuardedNavigation(navigate)).toBe(true)
    expect(window.confirm).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(requestCounts(client)).toEqual([1, 1, 0, 0])
  })

  it('can discard a ready card while preserving the other card pending write and guard', async () => {
    const write = deferred<void>()
    const client = clientFor()
    client.putMetadata.mockImplementation(() => write.promise)
    const report = vi.fn<(state: RecordEditState) => void>()
    const container = await render(client, report)
    await edit(container, '标签值 1', 'discard this')
    await edit(container, '元数据值 1', 'pending metadata')
    await click(container, '保存元数据')
    await click(container, '确认保存元数据')
    const before = requestCounts(client)
    expect(button(container, '放弃标签修改').disabled).toBe(false)
    await click(container, '放弃标签修改')
    expect(rows(container, '标签')).toEqual([['owner', 'alice']])
    expect(rows(container, '元数据')).toEqual([['note', 'pending metadata']])
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: true })
    expect(requestCounts(client)).toEqual(before)
  })
})

describe('discard readiness around submitted writes', () => {
  it.each(['writing', 'readback', 'write-uncertain', 'readback-uncertain'] as const)('does not discard a %s draft or invent a clean baseline', async (phase) => {
    const write = deferred<void>()
    const readback = deferred<Record<string, string>>()
    const client = clientFor()
    client.putTags.mockImplementation(() => write.promise)
    client.getTags.mockResolvedValueOnce({ owner: 'alice' }).mockImplementation(() => readback.promise)
    const report = vi.fn<(state: RecordEditState) => void>()
    const container = await render(client, report)
    await edit(container, '标签值 1', 'submitted draft')
    await click(container, '保存标签')
    await click(container, '确认保存标签')
    if (phase === 'write-uncertain') await act(async () => { write.reject(new Error('request outcome unavailable')); await write.promise.catch(() => undefined) })
    if (phase === 'readback' || phase === 'readback-uncertain') await act(async () => { write.resolve(); await write.promise })
    if (phase === 'readback-uncertain') await act(async () => { readback.reject(new Error('readback unavailable')); await readback.promise.catch(() => undefined) })
    const before = requestCounts(client)
    vi.mocked(window.confirm).mockClear()
    expect(button(container, '放弃标签修改').disabled).toBe(true)
    await click(container, '放弃标签修改')
    expect(window.confirm).not.toHaveBeenCalled()
    expect(rows(container, '标签')).toEqual([['owner', 'submitted draft']])
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: true })
    expect(requestCounts(client)).toEqual(before)
    expect(editor(container, '标签').textContent).not.toContain('已放弃标签修改')
  })

  it('does not discard if a save begins inside the native confirmation callback', async () => {
    const write = deferred<void>()
    const client = clientFor()
    client.putTags.mockImplementation(() => write.promise)
    const report = vi.fn<(state: RecordEditState) => void>()
    const container = await render(client, report)
    await edit(container, '标签值 1', 'in-flight draft')
    await click(container, '保存标签')
    const submit = button(container, '确认保存标签')
    vi.mocked(window.confirm).mockImplementation(() => { submit.click(); return true })
    await click(container, '放弃标签修改')
    expect(client.putTags).toHaveBeenCalledExactlyOnceWith(literalKey, { owner: 'in-flight draft' })
    expect(rows(container, '标签')).toEqual([['owner', 'in-flight draft']])
    expect(report).toHaveBeenLastCalledWith({ dirty: true, pending: true })
    expect(editor(container, '标签').textContent).not.toContain('已放弃标签修改')
    expect(client.getTags).toHaveBeenCalledTimes(1)
  })

  it('uses the authoritative post-save readback as the next discard baseline', async () => {
    const latest = Object.fromEntries([['server-key', '  server value\n📦 '], ['', '']])
    const client = clientFor()
    client.getTags.mockResolvedValueOnce({ owner: 'alice' }).mockResolvedValue(latest)
    const report = vi.fn<(state: RecordEditState) => void>()
    const container = await render(client, report)
    await edit(container, '标签值 1', 'submitted')
    await click(container, '保存标签')
    await click(container, '确认保存标签')
    expect(rows(container, '标签')).toEqual(Object.entries(latest))
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
    await edit(container, '标签键 1', 'local replacement')
    await edit(container, '标签值 1', 'local new value')
    const before = requestCounts(client)
    await click(container, '放弃标签修改')
    expect(rows(container, '标签')).toEqual(Object.entries(latest))
    expect(requestCounts(client)).toEqual(before)
    expect(requestCounts(client)).toEqual([2, 1, 1, 0])
    expect(report).toHaveBeenLastCalledWith({ dirty: false, pending: false })
  })
})
