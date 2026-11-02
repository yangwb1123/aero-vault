import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { FileListView } from '../api/files'
import type { FilePage, VaultClient, VaultObject } from '../api/vault'
import { useFileFind } from './useFileFind'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
type Props = { client: VaultClient; prefix: string; deleted: boolean; view: FileListView }
let mounted: { container: HTMLDivElement; root: Root } | undefined
let find: ReturnType<typeof useFileFind>
const object = (key: string, extra: Partial<VaultObject> = {}): VaultObject => ({
  bucket: 'default', key, size: 4, etag: 'old', backend: 'local',
  created_at: '2026-10-06T10:00:00Z', updated_at: '2026-10-06T10:00:00Z', ...extra,
})
const page = (objects: VaultObject[] = [], next_marker?: string): FilePage => ({
  objects, has_more: next_marker !== undefined, next_marker,
})
function clientWith(listFiles: VaultClient['listFiles']): VaultClient {
  return { listFiles } as VaultClient
}
function Probe(props: Props): null {
  find = useFileFind(props.client, props.prefix, props.deleted, props.view)
  return null
}
function mount(client: VaultClient, changes: Partial<Props> = {}) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { container, root }
  let props: Props = { client, prefix: '', deleted: false, view: 'all', ...changes }
  const render = (next: Partial<Props>) => {
    props = { ...props, ...next }
    act(() => root.render(<Probe {...props} />))
  }
  render({})
  return render
}
async function perform(action: () => void): Promise<void> {
  await act(async () => { action(); await Promise.resolve() })
}
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  let reject: (reason: Error) => void = () => undefined
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail })
  return { promise, resolve, reject }
}
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

  it('does not read on mount or scope edits, and propagates the exact literal prefix and scope', async () => {
    const listFiles = vi.fn(async () => page())
    const render = mount(clientWith(listFiles))
    render({ prefix: ' 目录%2F+?#_ ', deleted: true, view: 'mine' })
    expect(listFiles).not.toHaveBeenCalled()
    await perform(find.start)
    expect(listFiles).toHaveBeenCalledExactlyOnceWith(' 目录%2F+?#_ ', true, '', 'mine')
    expect(find.pages).toBe(1)
    expect(find.hasMore).toBe(false)
  })

  it('discovers an exact descendant after the first 200 results without automatic crawling', async () => {
    const first = Array.from({ length: 200 }, (_, i) => object(`Needle/${i}`))
    const target = object('Needle/deep/report.txt')
    const listFiles = vi.fn<VaultClient['listFiles']>()
      .mockResolvedValueOnce(page(first, ' opaque%2F+?# 游标 ')).mockResolvedValueOnce(page([target]))
    mount(clientWith(listFiles), { prefix: 'Needle', deleted: true, view: 'mine' })
    await perform(find.start)
    expect(find.objects).toHaveLength(200)
    expect(find.objects).not.toContainEqual(target)
    expect(find.hasMore).toBe(true)
    expect(listFiles).toHaveBeenCalledTimes(1)
    await perform(find.loadMore)
    expect(find.objects).toEqual([...first, target])
    expect(find.pages).toBe(2)
    expect(find.hasMore).toBe(false)
    expect(listFiles.mock.calls).toEqual([
      ['Needle', true, '', 'mine'], ['Needle', true, ' opaque%2F+?# 游标 ', 'mine'],
    ])
    await perform(find.loadMore)
    expect(listFiles).toHaveBeenCalledTimes(2)
  })

  it('matches case-sensitive literal prefixes across descendants, not substrings or normalized directories', async () => {
    const prefix = ' Ab%_2F+?# '
    const matches = [object(prefix), object(`${prefix}suffix`), object(`${prefix}/deep/a`)]
    const listFiles = vi.fn(async () => page([...matches, object(`x${prefix}`), object(prefix.toLowerCase()),
      object(prefix.trim()), object(`${prefix}/`, { content_type: 'application/x-directory' })]))
    mount(clientWith(listFiles), { prefix })
    await perform(find.start)
    expect(find.objects).toEqual(matches)
    expect(listFiles).toHaveBeenCalledExactlyOnceWith(prefix, false, '', 'all')
  })

  it('deduplicates only exact bucket+Key identities and updates repeated metadata in backend order', async () => {
    const first = [object('pre/A'), object('pre/a'), object('pre/%2F'), object('pre//'), object('pre/ a ')]
    const updated = object('pre/A', { etag: 'new', size: 20 })
    const listFiles = vi.fn<VaultClient['listFiles']>()
      .mockResolvedValueOnce(page(first, 'z')).mockResolvedValueOnce(page([updated, object('pre/B'), object('pre/B')]))
    mount(clientWith(listFiles), { prefix: 'pre' })
    await perform(find.start)
    await perform(find.loadMore)
    expect(find.objects).toEqual([updated, ...first.slice(1), object('pre/B')])
    expect(find.objects).toHaveLength(6)
  })

  it('keeps directory-only, case-filtered and empty continuation pages partial until exhaustion', async () => {
    const listFiles = vi.fn<VaultClient['listFiles']>()
      .mockResolvedValueOnce(page([object('pre/dir/', { content_type: 'application/x-directory' })], 'Z'))
      .mockResolvedValueOnce(page([object('PRE/a')], 'A'))
      .mockResolvedValueOnce(page([], '  ')).mockResolvedValueOnce(page())
    mount(clientWith(listFiles), { prefix: 'pre' })
    for (let i = 1; i <= 3; i += 1) {
      await perform(i === 1 ? find.start : find.loadMore)
      expect(find.objects).toEqual([])
      expect(find.pages).toBe(i)
      expect(find.hasMore).toBe(true)
      expect(find.blocked).toBe(false)
      expect(listFiles).toHaveBeenCalledTimes(i)
    }
    await perform(find.loadMore)
    expect(find.pages).toBe(4)
    expect(find.hasMore).toBe(false)
    expect(find.objects).toEqual([])
    expect(listFiles.mock.calls.map((args) => args[2])).toEqual(['', 'Z', 'A', '  '])
  })

  it('supports empty-prefix exhausted-empty results, then explicitly restarts from the first page', async () => {
    const listFiles = vi.fn(async () => page())
    mount(clientWith(listFiles))
    expect(find.pages).toBe(0)
    await perform(find.start)
    expect(find.objects).toEqual([])
    expect(find.pages).toBe(1)
    expect(find.hasMore).toBe(false)
    await perform(find.start)
    expect(find.pages).toBe(1)
    expect(listFiles.mock.calls).toEqual([['', false, '', 'all'], ['', false, '', 'all']])
  })
  it.each([undefined, '', null, 123, {}, '\ud800'])('blocks unusable cursor %j while preserving rows and permits restart', async (marker) => {
    const invalid = { objects: [object('pre/a')], has_more: true, next_marker: marker } as unknown as FilePage
    const listFiles = vi.fn<VaultClient['listFiles']>().mockResolvedValueOnce(invalid).mockResolvedValueOnce(page())
    mount(clientWith(listFiles), { prefix: 'pre' })
    await perform(find.start)
    expect(find.objects).toEqual([object('pre/a')])
    expect(find.hasMore).toBe(true)
    expect(find.blocked).toBe(true)
    expect(find.error?.message).toContain('游标不可用或重复')
    await perform(find.loadMore)
    expect(listFiles).toHaveBeenCalledTimes(1)
    await perform(find.retry)
    expect(listFiles.mock.calls).toEqual([['pre', false, '', 'all'], ['pre', false, '', 'all']])
    expect(find.error).toBeUndefined()
    expect(find.blocked).toBe(false)
    expect(find.hasMore).toBe(false)
    expect(find.objects).toEqual([])
  })

  it.each([['a', 'a'], ['a', 'b', 'a']])('blocks a repeated cursor cycle %j without requesting another page', async (...markers) => {
    const listFiles = vi.fn<VaultClient['listFiles']>()
    for (const marker of markers) listFiles.mockResolvedValueOnce(page([object(`pre/${marker}`)], marker))
    mount(clientWith(listFiles), { prefix: 'pre' })
    await perform(find.start)
    for (let i = 1; i < markers.length; i += 1) await perform(find.loadMore)
    expect(find.pages).toBe(markers.length)
    expect(find.blocked).toBe(true)
    expect(find.hasMore).toBe(true)
    expect(find.objects.map((item) => item.key)).toEqual([...new Set(markers)].map((marker) => `pre/${marker}`))
    await perform(find.loadMore)
    expect(listFiles).toHaveBeenCalledTimes(markers.length)
  })

  it('retains partial results and retries the exact failed continuation once per click', async () => {
    const failure = new Error('provider unavailable')
    const listFiles = vi.fn<VaultClient['listFiles']>().mockResolvedValueOnce(page([object('pre/a')], '%2F+?# '))
      .mockRejectedValueOnce(failure).mockResolvedValueOnce(page([object('pre/b')]))
    mount(clientWith(listFiles), { prefix: 'pre', view: 'mine', deleted: true })
    await perform(find.start)
    await perform(find.loadMore)
    expect(find.objects).toEqual([object('pre/a')])
    expect(find.error).toBe(failure)
    expect(find.pages).toBe(1)
    expect(find.hasMore).toBe(true)
    await perform(find.retry)
    expect(find.objects).toEqual([object('pre/a'), object('pre/b')])
    expect(find.error).toBeUndefined()
    expect(find.hasMore).toBe(false)
    expect(listFiles.mock.calls).toEqual([
      ['pre', true, '', 'mine'], ['pre', true, '%2F+?# ', 'mine'], ['pre', true, '%2F+?# ', 'mine'],
    ])
  })

  it.each([{}, { objects: null, has_more: false }, { objects: [], has_more: 'false' },
    { objects: [object('a', { bucket: 'other' })], has_more: false }])('does not fabricate empty success for malformed page %j', async (invalid) => {
    const listFiles = vi.fn(async () => invalid as FilePage)
    mount(clientWith(listFiles))
    await perform(find.start)
    expect(find.pages).toBe(0)
    expect(find.error).toBeInstanceOf(Error)
    expect(find.objects).toEqual([])
    await perform(find.retry)
    expect(listFiles).toHaveBeenCalledTimes(2)
    expect(find.pages).toBe(0)
  })

  it('deduplicates concurrent initial and continuation clicks synchronously', async () => {
    const first = deferred<FilePage>()
    const second = deferred<FilePage>()
    const listFiles = vi.fn<VaultClient['listFiles']>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    mount(clientWith(listFiles))
    act(() => { find.start(); find.start() })
    expect(listFiles).toHaveBeenCalledTimes(1)
    await perform(() => first.resolve(page([object('a')], 'a')))
    act(() => { find.loadMore(); find.loadMore() })
    expect(listFiles).toHaveBeenCalledTimes(2)
    expect(find.loading).toBe(true)
    await perform(() => second.resolve(page([object('b')])))
    expect(find.loading).toBe(false)
    expect(find.objects).toEqual([object('a'), object('b')])
  })
  it.each(['client', 'prefix', 'view', 'deleted'] as const)('hides old rows and ignores late completion on %s change', async (scope) => {
    const pending = deferred<FilePage>()
    const listFiles = vi.fn<VaultClient['listFiles']>().mockResolvedValueOnce(page([object('old/a')], 'old/a'))
      .mockReturnValueOnce(pending.promise).mockResolvedValueOnce(page([object('fresh/a')]))
    const render = mount(clientWith(listFiles))
    await perform(find.start)
    act(() => find.loadMore())
    const changes: Partial<Props> = {}
    if (scope === 'client') changes.client = clientWith(async () => page([object('fresh/a')]))
    if (scope === 'prefix') changes.prefix = 'fresh'
    if (scope === 'view') changes.view = 'mine'
    if (scope === 'deleted') changes.deleted = true
    render(changes)
    expect(find.objects).toEqual([])
    expect(find.pages).toBe(0)
    expect(find.loading).toBe(false)
    await perform(find.start)
    await perform(() => pending.resolve(page([object('stale/a')], 'stale/a')))
    expect(find.objects).toEqual([object('fresh/a')])
    expect(find.pages).toBe(1)
    expect(find.hasMore).toBe(false)
    expect(find.error).toBeUndefined()
  })

  it('does not let an old rejection release or overwrite a newer pending query', async () => {
    const old = deferred<FilePage>()
    const next = deferred<FilePage>()
    const listFiles = vi.fn<VaultClient['listFiles']>().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
    const render = mount(clientWith(listFiles), { prefix: 'old' })
    act(() => find.start())
    render({ prefix: 'next' })
    act(() => find.start())
    await perform(() => old.reject(new Error('stale request')))
    expect(find.loading).toBe(true)
    expect(find.error).toBeUndefined()
    act(() => find.start())
    expect(listFiles).toHaveBeenCalledTimes(2)
    await perform(() => next.resolve(page([object('next/a')])))
    expect(find.objects).toEqual([object('next/a')])
    expect(find.loading).toBe(false)
  })

  it('rejects retained callbacks from an earlier query activation, even after returning to the same query', async () => {
    const listFiles = vi.fn(async () => page([object('pre/a')], 'pre/a'))
    const render = mount(clientWith(listFiles), { prefix: 'pre' })
    await perform(find.start)
    const staleStart = find.start
    const staleMore = find.loadMore
    render({ prefix: 'other' })
    render({ prefix: 'pre' })
    await perform(() => { staleStart(); staleMore() })
    expect(listFiles).toHaveBeenCalledTimes(1)
    expect(find.pages).toBe(0)
    await perform(find.start)
    expect(listFiles).toHaveBeenCalledTimes(2)
  })

  it('ignores completion after unmount without dispatching another request', async () => {
    const pending = deferred<FilePage>()
    const listFiles = vi.fn(() => pending.promise)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mount(clientWith(listFiles))
    act(() => find.start())
    const staleStart = find.start
    act(() => mounted?.root.unmount())
    mounted?.container.remove()
    mounted = undefined
    await perform(() => pending.resolve(page([object('stale/a')], 'stale/a')))
    await perform(staleStart)
    expect(listFiles).toHaveBeenCalledTimes(1)
    expect(error).not.toHaveBeenCalled()
  })
