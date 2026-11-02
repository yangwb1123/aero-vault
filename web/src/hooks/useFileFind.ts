import * as React from 'react'
import type { FileListView } from '../api/files'
import type { FilePage, VaultClient, VaultObject } from '../api/vault'

type FindState = {
  client: VaultClient
  scopeKey: string
  objects: VaultObject[]
  pages: number
  hasMore: boolean
  nextMarker?: string
  markers: ReadonlySet<string>
  loading: boolean
  blocked: boolean
  error?: Error
  attemptMarker: string
}
type Fence = { id: number; pending: boolean; active: boolean }

function emptyFind(client: VaultClient, scopeKey: string): FindState {
  return { client, scopeKey, objects: [], pages: 0, hasMore: false, markers: new Set(),
    loading: false, blocked: false, attemptMarker: '' }
}

function usableMarker(marker: unknown): marker is string {
  // No trimming or ordering: whitespace and Unicode Keys are valid opaque cursors.
  return typeof marker === 'string' && marker.length > 0 &&
    new URLSearchParams({ marker }).get('marker') === marker
}

function matchingFiles(page: FilePage, prefix: string): VaultObject[] {
  if (!page || !Array.isArray(page.objects) || typeof page.has_more !== 'boolean') {
    throw new Error('文件列表响应不可用，请重试。')
  }
  for (const item of page.objects) {
    if (!item || item.bucket !== 'default' || typeof item.key !== 'string' || !item.key) {
      throw new Error('文件列表对象位置不匹配，请重新查找。')
    }
  }
  // Some list backends match case-insensitively. Find is always case-sensitive.
  return page.objects.filter((item) => item.key.startsWith(prefix) && item.content_type !== 'application/x-directory')
}

function mergeFiles(previous: VaultObject[], next: VaultObject[]): VaultObject[] {
  const objects = new Map<string, VaultObject>()
  for (const item of [...previous, ...next]) objects.set(JSON.stringify([item.bucket, item.key]), item)
  return [...objects.values()]
}

function acceptPage(source: FindState, page: FilePage, prefix: string): FindState {
  const objects = mergeFiles(source.objects, matchingFiles(page, prefix))
  const markers = new Set(source.markers)
  const blocked = page.has_more && (!usableMarker(page.next_marker) || markers.has(page.next_marker))
  if (!blocked && page.has_more && page.next_marker) markers.add(page.next_marker)
  return { ...source, objects, markers, pages: source.pages + 1, hasMore: page.has_more,
    nextMarker: blocked ? undefined : page.next_marker, loading: false, blocked,
    error: blocked ? new Error('后续页面游标不可用或重复；结果尚未完整，请重新查找。') : undefined }
}

async function fetchFindPage(
  source: FindState, prefix: string, deleted: boolean, view: FileListView, marker: string,
  fence: Fence, update: React.Dispatch<React.SetStateAction<FindState | undefined>>,
): Promise<void> {
  if (fence.pending || !fence.active) return
  const id = ++fence.id
  fence.pending = true
  const isCurrent = () => fence.active && fence.id === id
  const attempt = { ...source, loading: true, error: undefined, attemptMarker: marker }
  update(attempt)
  try {
    const page = await source.client.listFiles(prefix, deleted, marker, view)
    if (isCurrent()) update(acceptPage(attempt, page, prefix))
  } catch (reason) {
    if (isCurrent()) update({ ...attempt, loading: false,
      error: reason instanceof Error ? reason : new Error('查找文件失败，请重试。') })
  } finally {
    if (isCurrent()) fence.pending = false
  }
}

/** No automatic reads or page draining: every request requires an explicit action. */
export function useFileFind(client: VaultClient, prefix: string, deleted: boolean, view: FileListView) {
  const scopeKey = JSON.stringify([prefix, deleted, view])
  const [state, setState] = React.useState<FindState>()
  const fence = React.useMemo<Fence>(() => ({ id: 0, pending: false, active: true }), [client, scopeKey])
  React.useLayoutEffect(() => {
    fence.active = true
    setState(undefined)
    return () => { fence.id += 1; fence.pending = false; fence.active = false }
  }, [fence])
  const current = state?.client === client && state.scopeKey === scopeKey ? state : emptyFind(client, scopeKey)
  const start = () => void fetchFindPage(emptyFind(client, scopeKey), prefix, deleted, view, '', fence, setState)
  const loadMore = () => {
    if (!current.hasMore || current.blocked || !usableMarker(current.nextMarker)) return
    void fetchFindPage(current, prefix, deleted, view, current.nextMarker, fence, setState)
  }
  const retry = () => {
    if (current.blocked) start()
    else if (current.error) void fetchFindPage(current, prefix, deleted, view, current.attemptMarker, fence, setState)
  }
  return { objects: current.objects, pages: current.pages, hasMore: current.hasMore,
    loading: current.loading, blocked: current.blocked, error: current.error, start, loadMore, retry }
}
