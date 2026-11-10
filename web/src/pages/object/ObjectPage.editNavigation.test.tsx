import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VaultClient } from '../../api/vault'
import { runGuardedNavigation } from '../../navigationGuard'
import { ObjectPage } from './ObjectPage'

type EditState = { dirty: boolean; pending: boolean }
const metadata = vi.hoisted(() => ({
  reads: vi.fn(), unmounted: vi.fn(),
  callbacks: [] as Array<(state: EditState) => void>,
}))
vi.mock('./MetadataPanel', () => ({
  MetadataPanel: ({ client, objectKey, onEditStateChange }: {
    client: VaultClient; objectKey: string; onEditStateChange?(state: EditState): void
  }) => {
    const [draft, setDraft] = React.useState('')
    React.useLayoutEffect(() => {
      if (onEditStateChange) metadata.callbacks.push(onEditStateChange)
      return () => {
        metadata.unmounted(objectKey)
        onEditStateChange?.({ dirty: false, pending: false })
      }
    }, [client, objectKey, onEditStateChange])
    React.useEffect(() => { metadata.reads(client, objectKey) }, [client, objectKey])
    return <div aria-label="模拟键值编辑器">
      <p>{draft}</p>
      <button onClick={() => { setDraft('尚未保存的草稿'); onEditStateChange?.({ dirty: true, pending: false }) }}>编辑草稿</button>
      <button onClick={() => onEditStateChange?.({ dirty: true, pending: true })}>模拟保存待确认</button>
      <button onClick={() => { setDraft(''); onEditStateChange?.({ dirty: false, pending: false }) }}>标记已保存</button>
    </div>
  },
}))
vi.mock('./PreviewPanel', () => ({ PreviewPanel: () => <p>模拟内容预览</p> }))
vi.mock('./VersionsPanel', () => ({ VersionsPanel: () => <p>模拟对象版本</p> }))
vi.mock('./GovernancePanel', () => ({ GovernancePanel: () => null }))
vi.mock('../access/ACLPanel', () => ({ ACLPanel: () => null }))
vi.mock('../access/SharePanel', () => ({ SharePanel: () => null }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const client = {} as VaultClient
const literalKey = ' team/资料 +%20?#/ report.txt '
let mounted: { root: Root; container: HTMLDivElement } | undefined

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  metadata.callbacks = []
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

async function render(options: { client?: VaultClient; objectKey?: string; deleted?: boolean; onBack?: () => void } = {}) {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { container, root: createRoot(container) }
  }
  await act(async () => mounted?.root.render(<ObjectPage client={options.client ?? client}
    objectKey={options.objectKey ?? literalKey} deleted={options.deleted ?? false}
    onBack={options.onBack ?? (() => undefined)} onRestored={() => undefined} />))
  return mounted.container
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const target = [...container.querySelectorAll('button')].find((entry) => entry.textContent === label)
  if (!target) throw new Error(`missing button: ${label}`)
  return target
}

async function click(container: HTMLElement, label: string): Promise<void> {
  await act(async () => { button(container, label).click() })
}

function activeTab(container: HTMLElement): string | null | undefined {
  return container.querySelector('[role="tab"][aria-selected="true"]')?.textContent
}

describe('object editing navigation guard', () => {
  it('keeps initial and deleted object views lazy until the metadata tab is selected', async () => {
    const container = await render()
    expect(activeTab(container)).toBe('内容预览')
    expect(metadata.reads).not.toHaveBeenCalled()
    expect(container.querySelector('[aria-label="模拟键值编辑器"]')).toBeNull()
    await click(container, '标签与元数据')
    expect(metadata.reads).toHaveBeenCalledExactlyOnceWith(client, literalKey)
    await render({ deleted: true })
    expect(activeTab(container)).toBe('访问与合规')
    expect(button(container, '标签与元数据').disabled).toBe(true)
    const count = metadata.reads.mock.calls.length
    await click(container, '标签与元数据')
    expect(metadata.reads).toHaveBeenCalledTimes(count)
  })

  it('retains a dirty draft when a tab change is rejected and unmounts only after acceptance', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const container = await render()
    await click(container, '标签与元数据')
    await click(container, '编辑草稿')
    const editor = container.querySelector('[aria-label="模拟键值编辑器"]')
    await click(container, '对象版本')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0][0]).toContain('有尚未保存的修改')
    expect(activeTab(container)).toBe('标签与元数据')
    expect(container.querySelector('[aria-label="模拟键值编辑器"]')).toBe(editor)
    expect(container.textContent).toContain('尚未保存的草稿')
    expect(metadata.unmounted).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    await click(container, '对象版本')
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(activeTab(container)).toBe('对象版本')
    expect(container.querySelector('[aria-label="模拟键值编辑器"]')).toBeNull()
    expect(metadata.unmounted).toHaveBeenCalledExactlyOnceWith(literalKey)
    await click(container, '内容预览')
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('asks once for each Back action and does not call onBack after rejection', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const navigated = vi.fn()
    const onBack = vi.fn(() => { runGuardedNavigation(navigated) })
    const container = await render({ onBack })
    await click(container, '标签与元数据')
    await click(container, '编辑草稿')
    await click(container, '返回文件')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(onBack).not.toHaveBeenCalled()
    expect(navigated).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    await click(container, '返回文件')
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(navigated).toHaveBeenCalledTimes(1)
  })

  it('does not confirm clean tab changes or Back, including after a draft is marked saved', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const onBack = vi.fn()
    const container = await render({ onBack })
    await click(container, '标签与元数据')
    await click(container, '对象版本')
    await click(container, '标签与元数据')
    await click(container, '编辑草稿')
    await click(container, '标记已保存')
    await click(container, '返回文件')
    expect(confirm).not.toHaveBeenCalled()
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('warns that an already-sent pending save may still take effect', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const container = await render()
    await click(container, '标签与元数据')
    await click(container, '模拟保存待确认')
    await click(container, '内容预览')
    expect(confirm).toHaveBeenCalledExactlyOnceWith('保存结果尚未确认。离开会丢弃本地编辑，已发送的请求仍可能生效。确定离开？')
    expect(activeTab(container)).toBe('标签与元数据')
  })

  it.each(['client', 'objectKey'] as const)('does not retain an old %s guard or accept a late old-scope report', async (changed) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const onBack = vi.fn()
    const container = await render({ onBack })
    await click(container, '标签与元数据')
    await click(container, '编辑草稿')
    const oldReport = metadata.callbacks[0]
    await render({ onBack, ...(changed === 'client' ? { client: {} as VaultClient } : { objectKey: 'other/key.txt' }) })
    expect(activeTab(container)).toBe('内容预览')
    expect(container.textContent).not.toContain('尚未保存的草稿')
    await act(async () => { oldReport({ dirty: true, pending: true }) })
    await click(container, '返回文件')
    expect(confirm).not.toHaveBeenCalled()
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it.each(['client', 'objectKey'] as const)('does not let an old %s callback clear a new-scope draft guard', async (changed) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const onBack = vi.fn()
    const container = await render({ onBack })
    await click(container, '标签与元数据')
    const oldReport = metadata.callbacks[0]
    await render({ onBack, ...(changed === 'client' ? { client: {} as VaultClient } : { objectKey: 'other/key.txt' }) })
    await click(container, '标签与元数据')
    await click(container, '编辑草稿')
    await act(async () => { oldReport({ dirty: false, pending: false }) })
    await click(container, '返回文件')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(onBack).not.toHaveBeenCalled()
    expect(container.textContent).toContain('尚未保存的草稿')
  })

  it('only blocks browser unload while dirty or pending and unregisters on unmount', async () => {
    const container = await render()
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)
    await click(container, '标签与元数据')
    await click(container, '编辑草稿')
    const dirty = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirty)
    expect(dirty.defaultPrevented).toBe(true)
    await click(container, '标记已保存')
    const saved = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(saved)
    expect(saved.defaultPrevented).toBe(false)
    await click(container, '模拟保存待确认')
    const pending = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(pending)
    expect(pending.defaultPrevented).toBe(true)
    act(() => mounted?.root.unmount())
    mounted?.container.remove()
    mounted = undefined
    const unmounted = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unmounted)
    expect(unmounted.defaultPrevented).toBe(false)
  })
})
