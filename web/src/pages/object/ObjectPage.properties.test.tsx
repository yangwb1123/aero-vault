import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ObjectProperties } from '../../api/objectProperties'
import { VaultApiError } from '../../api/transport'
import type { VaultClient } from '../../api/vault'
import { ObjectPage } from './ObjectPage'
import type { RecordEditState } from './RecordEditor'

vi.mock('./PreviewPanel', () => ({ PreviewPanel: () => <p>模拟预览内容</p> }))
vi.mock('./VersionsPanel', () => ({ VersionsPanel: () => null }))
vi.mock('./GovernancePanel', () => ({ GovernancePanel: () => null }))
vi.mock('../access/ACLPanel', () => ({ ACLPanel: () => null }))
vi.mock('../access/SharePanel', () => ({ SharePanel: () => null }))
vi.mock('./MetadataPanel', () => ({
  MetadataPanel: ({ onEditStateChange }: { onEditStateChange?: (state: RecordEditState) => void }) => {
    React.useLayoutEffect(() => () => onEditStateChange?.({ dirty: false, pending: false }), [onEditStateChange])
    return <button onClick={() => onEditStateChange?.({ dirty: true, pending: false })}>模拟修改草稿</button>
  },
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const key = ' 资料/报告%2F+?#/thumbnail '
const observed: ObjectProperties = {
  sizeBytes: 9_007_199_254_740_993n,
  contentType: 'text/plain; charset=utf-8',
  lastModified: 'Fri, 27 Nov 2026 14:32:10 GMT',
  etag: '"opaque+<id>"',
  contentEncoding: 'gzip',
  storageClass: 'COLD',
}
let mounted: { root: Root; container: HTMLDivElement } | undefined

function clientFor() {
  const head = vi.fn<VaultClient['headObject']>(async () => observed)
  return { head, client: { headObject: head } as unknown as VaultClient }
}

async function render(client: VaultClient, props: { objectKey?: string; deleted?: boolean } = {}) {
  if (!mounted) {
    const container = document.createElement('div')
    document.body.append(container)
    mounted = { root: createRoot(container), container }
  }
  await act(async () => mounted?.root.render(<ObjectPage client={client} objectKey={props.objectKey ?? key}
    deleted={props.deleted ?? false} onBack={() => undefined} onRestored={() => undefined} />))
  return mounted.container
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const control = [...container.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === label)
  if (!control) throw new Error(`missing button ${label}`)
  return control
}

function properties(container: HTMLElement): HTMLElement | null {
  return container.querySelector('[aria-label="对象属性"]')
}

async function click(container: HTMLElement, label: string): Promise<void> {
  await act(async () => { button(container, label).click() })
}

function deferredProperties() {
  let resolve!: (value: ObjectProperties) => void
  const promise = new Promise<ObjectProperties>((accept) => { resolve = accept })
  return { promise, resolve }
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

describe('object properties tab', () => {
  it('loads only when selected and refreshes the exact same current object', async () => {
    const { client, head } = clientFor()
    head.mockResolvedValueOnce(observed).mockResolvedValue({ sizeBytes: 0n, etag: '"fresh"' })
    const container = await render(client)
    expect(container.textContent).toContain('模拟预览内容')
    expect(properties(container)).toBeNull()
    expect(head).not.toHaveBeenCalled()

    await click(container, '对象属性')
    expect(head).toHaveBeenCalledExactlyOnceWith(key, expect.any(AbortSignal))
    const panel = properties(container)!
    expect(panel.textContent).toContain('9,007,199,254,740,993 字节')
    expect(panel.textContent).toContain('text/plain; charset=utf-8')
    expect(panel.textContent).toContain('"opaque+<id>"')
    expect(panel.textContent).toContain('gzip')
    expect(panel.textContent).toContain('COLD')
    expect(panel.querySelector('time')?.dateTime).toBe('2026-11-27T14:32:10.000Z')

    await click(container, '刷新属性')
    expect(head.mock.calls.map(([objectKey]) => objectKey)).toEqual([key, key])
    expect(panel.textContent).toContain('0 字节')
    expect(panel.textContent).toContain('"fresh"')
    expect(panel.textContent).not.toContain('内容编码')
    expect(panel.textContent).not.toContain('存储类别')
    expect(panel.querySelector('time')).toBeNull()
  })

  it.each([[403, '没有访问权限'], [404, '资源不存在或不可用']] as const)(
    'presents HTTP %s independently and retries only on an explicit action', async (status, label) => {
      const { client, head } = clientFor()
      head.mockRejectedValueOnce(new VaultApiError(status, 'HTTPError', `HTTP ${status}`, 'object-head-1'))
      const container = await render(client)
      await click(container, '对象属性')
      expect(head).toHaveBeenCalledTimes(1)
      expect(properties(container)?.textContent).toContain(label)
      expect(properties(container)?.textContent).toContain('object-head-1')
      expect(properties(container)?.querySelector('dl')).toBeNull()
      await click(container, '重试')
      expect(head).toHaveBeenCalledTimes(2)
      expect(properties(container)?.textContent).toContain(observed.etag!)
    },
  )

  it('keeps four-digit years exact instead of applying the browser legacy date heuristic', async () => {
    const { client, head } = clientFor()
    head.mockResolvedValue({ lastModified: 'Mon, 01 Jan 0001 00:00:00 GMT' })
    const container = await render(client)
    await click(container, '对象属性')
    expect(properties(container)?.querySelector('time')?.dateTime).toBe('0001-01-01T00:00:00.000Z')
  })

  it.each(['preview', 'object', 'client', 'recycle'] as const)(
    'aborts and fences a late result when returning through %s scope', async (change) => {
      const old = deferredProperties()
      const { client, head } = clientFor()
      const other = clientFor()
      head.mockImplementationOnce(() => old.promise)
      const container = await render(client)
      await click(container, '对象属性')
      const signal = head.mock.calls[0][1]
      if (change === 'preview') await click(container, '内容预览')
      if (change === 'object') await render(client, { objectKey: 'other' })
      if (change === 'client') await render(other.client)
      if (change === 'recycle') {
        await render(client, { deleted: true })
        expect(button(container, '对象属性').disabled).toBe(true)
        await click(container, '对象属性')
      }
      expect(properties(container)).toBeNull()
      expect(signal?.aborted).toBe(true)
      expect(head).toHaveBeenCalledTimes(1)
      expect(other.head).not.toHaveBeenCalled()

      await render(client)
      await click(container, '对象属性')
      await act(async () => { old.resolve({ etag: '"obsolete"' }); await old.promise })
      expect(head).toHaveBeenCalledTimes(2)
      expect(properties(container)?.textContent).toContain(observed.etag!)
      expect(container.textContent).not.toContain('"obsolete"')
    },
  )

  it('preserves existing draft protection when opening properties from metadata', async () => {
    const { client, head } = clientFor()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const container = await render(client)
    await click(container, '标签与元数据')
    await click(container, '模拟修改草稿')
    await click(container, '对象属性')
    expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('有尚未保存的修改'))
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('标签与元数据')
    expect(head).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    await click(container, '对象属性')
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(head).toHaveBeenCalledExactlyOnceWith(key, expect.any(AbortSignal))
  })
})
