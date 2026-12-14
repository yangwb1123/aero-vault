import * as React from 'react'
import { IrisAlert, IrisButton, IrisInput, IrisSwitch } from '@iris-ui-kit/react'
import { listNextFilePage } from '../api/filePagination'
import type { FolderListing } from '../api/files'
import type { FilePage, VaultClient, VaultObject } from '../api/vault'
import { PageError, PageHeader, PageLoading } from '../components/Page'
import { useObjectDownload } from '../hooks/useObjectDownload'
import { useFolderPagination } from '../hooks/useFolderPagination'
import { useResource } from '../hooks/useResource'
import { BatchToolbar } from './files/BatchToolbar'
import { BatchResultsPanel } from './files/BatchResultsPanel'
import { createFileCommands } from './files/fileCommands'
import { FileDownloadNotice } from './files/FileDownloadNotice'
import { FileFindPanel } from './files/FileFindPanel'
import { FileQuickPreview } from './files/FileQuickPreview'
import { FileSharePanel } from './files/FileSharePanel'
import { FileTable } from './files/FileTable'
import { FolderBrowser } from './files/FolderBrowser'
import { defaultFileFilter, filterLoadedFiles, isFileFilterActive, type FileFilter } from './files/fileFilter'
import { defaultFileLocation, type FileLocation } from './files/fileLocation'
import { normalizeFolderPath } from './files/folderPath'
import { isLiteralDirectFile } from './files/literalFolderPath'
import { RecycleToolbar } from './files/RecycleToolbar'
import { UploadPanel } from './files/UploadPanel'
import { useBatchActions } from './files/useBatchActions'
import type { FileSortMode } from './files/fileSort'

interface FileContinuation {
  client: VaultClient
  scopeKey: string
  objects: VaultObject[]
  nextMarker?: string
  hasMore: boolean
}

interface FilesResourceData {
  client: VaultClient
  scopeKey: string
  files: FilePage
  folders?: FolderListing
}

type FilesPageProps = {
  client: VaultClient
  onOpenObject(key: string, deleted: boolean): void
  location?: FileLocation
  onLocationChange?(location: FileLocation): void
}
type FileScope = ReturnType<typeof useFileScope>
type FileListing = ReturnType<typeof useFileListing>
type FileSelection = ReturnType<typeof useFileSelection>
type FileOperations = ReturnType<typeof useFileOperations>
type FileNavigation = ReturnType<typeof useFileLocation>

function useFileLocation({ location, onLocationChange }: FilesPageProps) {
  const [local, setLocal] = React.useState<FileLocation>({ ...defaultFileLocation })
  const { path, view, deleted, find } = location ?? local
  const current: FileLocation = { path, view, deleted, ...(find !== undefined ? { find } : {}) }
  const [prefix, setPrefix] = React.useState(current.path)
  React.useLayoutEffect(() => { setPrefix(current.path) }, [current.path])
  const change = (next: FileLocation) => {
    if (!location) setLocal(next)
    onLocationChange?.(next)
  }
  const navigate = (path: string) => {
    setPrefix(path)
    change({ ...current, path })
  }
  return { ...current, prefix, setPrefix, navigate, change,
    setView: (view: FileLocation['view']) => change({ ...current, view }),
    setDeleted: (deleted: boolean) => change({ ...current, deleted }) }
}

function useFileScope(client: VaultClient, scopeKey: string) {
  const scopeToken = React.useMemo(() => ({}), [client, scopeKey])
  const [sort, setSort] = React.useState<{ token: object; mode: FileSortMode }>({ token: scopeToken, mode: 'server' })
  const [filter, setFilter] = React.useState({ token: scopeToken, value: defaultFileFilter })
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [shareTarget, setShareTarget] = React.useState<{ client: VaultClient; scopeKey: string; object: VaultObject }>()
  const [actionBusy, setBusy] = React.useState('')
  const [message, setMessage] = React.useState<{ tone: 'success' | 'danger'; text: string }>()
  const [continuation, setContinuation] = React.useState<FileContinuation>()
  const [loadingMore, setLoadingMore] = React.useState(false)
  const loadingMoreRef = React.useRef(false)
  const fileScopeRef = React.useRef({ client, scopeKey })
  const fileRequestRef = React.useRef(0)
  const actionRequestRef = React.useRef(0)
  React.useLayoutEffect(() => {
    if (fileScopeRef.current.client === client && fileScopeRef.current.scopeKey === scopeKey) return
    fileScopeRef.current = { client, scopeKey }
    actionRequestRef.current += 1
    fileRequestRef.current += 1
    loadingMoreRef.current = false
    setContinuation(undefined)
    setLoadingMore(false)
    setSelected(new Set())
    setShareTarget(undefined)
    setBusy('')
    setMessage(undefined)
    setSort({ token: scopeToken, mode: 'server' })
    setFilter({ token: scopeToken, value: defaultFileFilter })
  }, [client, scopeKey, scopeToken])
  React.useEffect(() => () => {
    fileRequestRef.current += 1
    actionRequestRef.current += 1
  }, [])
  const sortMode: FileSortMode = sort.token === scopeToken ? sort.mode : 'server'
  const changeSort = (mode: FileSortMode) => setSort({ token: scopeToken, mode })
  const filterValue = filter.token === scopeToken ? filter.value : defaultFileFilter
  const changeFilter = (value: FileFilter) => setFilter({ token: scopeToken, value })
  return { client, scopeKey, scopeToken, sortMode, changeSort, filterValue, changeFilter,
    selected, setSelected, shareTarget, setShareTarget, actionBusy, setBusy,
    message, setMessage, continuation, setContinuation, loadingMore, setLoadingMore, loadingMoreRef,
    fileScopeRef, fileRequestRef, actionRequestRef }
}

function useFileListing(client: VaultClient, location: FileLocation, scope: FileScope) {
  const { path: activePrefix, deleted, view } = location
  const { scopeKey, continuation } = scope
  const load = React.useCallback(async () => {
    const [files, folders] = await Promise.all([
      view === 'all' ? client.listFiles(activePrefix, deleted) : client.listFiles(activePrefix, deleted, '', view),
      deleted ? Promise.resolve(undefined) : view === 'all' ? client.listFolder(activePrefix) : client.listFolder(activePrefix, view),
    ])
    return { client, scopeKey, files: filterFilePage(files, activePrefix, deleted), folders }
  }, [activePrefix, client, deleted, scopeKey, view])
  const resource = useResource<FilesResourceData>(load)
  const currentData = resource.data?.client === client && resource.data.scopeKey === scopeKey
    ? resource.data
    : undefined
  const folderPaging = useFolderPagination(client, activePrefix, view, currentData?.folders)
  const scopedContinuation = continuation?.client === client && continuation.scopeKey === scopeKey
    ? continuation
    : undefined
  const displayedPage = React.useMemo(() => currentData ? {
    ...currentData.files,
    objects: [...currentData.files.objects, ...(scopedContinuation?.objects ?? [])],
    next_marker: scopedContinuation ? scopedContinuation.nextMarker : currentData.files.next_marker,
    has_more: scopedContinuation?.hasMore ?? currentData.files.has_more,
  } : undefined, [currentData, scopedContinuation])
  const reloadFiles = () => {
    scope.fileRequestRef.current += 1
    scope.loadingMoreRef.current = false
    scope.setContinuation(undefined)
    scope.setLoadingMore(false)
    scope.setShareTarget(undefined)
    resource.reload()
  }
  return { resource, currentData, folderPaging, displayedPage, reloadFiles }
}

function beginFileAction(scope: FileScope) {
  const requestID = ++scope.actionRequestRef.current
  const target = { client: scope.client, scopeKey: scope.scopeKey }
  return () => scope.actionRequestRef.current === requestID &&
    scope.fileScopeRef.current.client === target.client && scope.fileScopeRef.current.scopeKey === target.scopeKey
}

function fileListBusy(busy: string, loading: boolean): boolean {
  return Boolean(busy) || loading
}

async function loadMoreFiles(scope: FileScope, location: FileLocation, listing: FileListing, busy: string) {
  const { displayedPage: page, resource } = listing
  const { client, scopeKey } = scope
  const { path: activePrefix, deleted, view } = location
  if (!page?.has_more || !page.next_marker || scope.loadingMoreRef.current || fileListBusy(busy, resource.loading)) return
  const target = { client, scopeKey, activePrefix, deleted, view }
  const requestID = ++scope.fileRequestRef.current
  const isCurrent = () => scope.fileRequestRef.current === requestID &&
    scope.fileScopeRef.current.client === target.client && scope.fileScopeRef.current.scopeKey === target.scopeKey
  scope.loadingMoreRef.current = true
  scope.setLoadingMore(true)
  scope.setMessage(undefined)
  try {
    const nextPage = await listNextFilePage(target.client, target.activePrefix, target.deleted, page.next_marker, target.view)
    if (!isCurrent()) return
    const filteredPage = filterFilePage(nextPage, target.activePrefix, target.deleted)
    scope.setContinuation((current) => {
      const previous = current?.client === target.client && current.scopeKey === target.scopeKey ? current : undefined
      return {
        client: target.client,
        scopeKey: target.scopeKey,
        objects: [...(previous?.objects ?? []), ...filteredPage.objects],
        nextMarker: filteredPage.next_marker,
        hasMore: filteredPage.has_more,
      }
    })
  } catch (reason) {
    if (isCurrent()) scope.setMessage({ tone: 'danger', text: reason instanceof Error ? reason.message : '加载更多文件失败' })
  } finally {
    if (isCurrent()) {
      scope.loadingMoreRef.current = false
      scope.setLoadingMore(false)
    }
  }
}

async function runFileAction(scope: FileScope, reloadFiles: () => void, label: string, action: () => Promise<void>) {
  const isCurrent = beginFileAction(scope)
  scope.setBusy(label); scope.setMessage(undefined)
  try {
    await action()
    if (isCurrent()) scope.setMessage({ tone: 'success', text: '操作已完成。' })
  } catch (reason) {
    if (isCurrent()) scope.setMessage({ tone: 'danger', text: reason instanceof Error ? reason.message : '操作失败' })
  } finally {
    if (isCurrent()) {
      scope.setBusy('')
      reloadFiles()
    }
  }
}

const emptyLoadedFiles: readonly VaultObject[] = []

function keepVisibleKeys(keys: ReadonlySet<string>, visible: ReadonlySet<string>): Set<string> {
  return new Set([...keys].filter((key) => visible.has(key)))
}

function useFileSelection(scope: FileScope, loadedFiles: readonly VaultObject[] = emptyLoadedFiles) {
  const { filterValue } = scope
  const filtering = isFileFilterActive(filterValue)
  const visibleObjects = React.useMemo(() => filterLoadedFiles(loadedFiles, filterValue), [loadedFiles, filterValue])
  const selectableKeys = React.useMemo(() => filtering ? new Set(visibleObjects.map((item) => item.key)) : undefined,
    [filtering, visibleObjects])
  const selected = selectableKeys ? keepVisibleKeys(scope.selected, selectableKeys) : scope.selected
  const setSelected: typeof scope.setSelected = (update) => scope.setSelected((previous) => {
    const current = selectableKeys ? keepVisibleKeys(previous, selectableKeys) : previous
    const next = typeof update === 'function' ? update(current) : update
    return selectableKeys ? keepVisibleKeys(next, selectableKeys) : next
  })
  const changeFilter = (filter: FileFilter) => {
    const nextKeys = new Set(filterLoadedFiles(loadedFiles, filter).map((item) => item.key))
    setSelected((current) => keepVisibleKeys(current, nextKeys))
    scope.changeFilter(filter)
  }
  const select = (keys: string[], checked: boolean) => setSelected((current) => {
    const next = new Set(current)
    keys.forEach((key) => checked ? next.add(key) : next.delete(key))
    return next
  })
  return { visibleObjects, selectableKeys, selected, setSelected, changeFilter, select }
}

function useFileOperations(scope: FileScope, listing: FileListing, location: FileLocation, selection: FileSelection) {
  const { client, scopeKey } = scope
  const commands = React.useMemo(() => createFileCommands(client), [client])
  const fileDownload = useObjectDownload(client, scopeKey)
  const busy = scope.actionBusy || (fileDownload.pending ? 'download' : '')
  const batch = useBatchActions({ client, scopeKey, selected: selection.selected, deleted: location.deleted,
    disabled: fileListBusy(busy, listing.resource.loading) || scope.loadingMore,
    beginAction: () => beginFileAction(scope), setSelected: selection.setSelected, setBusy: scope.setBusy,
    clearMessage: () => scope.setMessage(undefined), reload: listing.reloadFiles })
  const download = (item: VaultObject) => {
    if (location.deleted || scope.actionBusy || listing.resource.loading) return
    scope.setMessage(undefined)
    void fileDownload.download({ key: item.key })
  }
  return { commands, fileDownload, busy, download, batch,
    run: (label: string, action: () => Promise<void>) => runFileAction(scope, listing.reloadFiles, label, action),
    batchDelete: batch.remove,
    batchRestore: batch.restore,
    batchTag: batch.applyTags,
    loadMore: () => void loadMoreFiles(scope, location, listing, busy) }
}

export function FilesPage(props: FilesPageProps): React.ReactElement {
  const navigation = useFileLocation(props)
  if (navigation.find !== undefined) return <FileFindPanel client={props.client}
    location={{ path: navigation.path, view: navigation.view, deleted: navigation.deleted, find: navigation.find }}
    change={navigation.change} open={props.onOpenObject} />
  return <FileBrowser client={props.client} onOpenObject={props.onOpenObject} navigation={navigation} />
}

function FileBrowser({ client, onOpenObject, navigation }: {
  client: VaultClient; onOpenObject: FilesPageProps['onOpenObject']; navigation: FileNavigation
}): React.ReactElement {
  const scope = useFileScope(client, JSON.stringify([navigation.path, navigation.deleted, navigation.view]))
  const listing = useFileListing(client, navigation, scope)
  const selection = useFileSelection(scope, listing.displayedPage?.objects)
  const operations = useFileOperations(scope, listing, navigation, selection)
  const { shareTarget, scopeKey, message } = scope
  return (
    <section className="file-workbench">
      <FileLocationControls client={client} navigation={navigation} reload={listing.reloadFiles}
        busy={Boolean(operations.busy) || listing.resource.loading || scope.loadingMore} />
      {!navigation.deleted && shareTarget?.client === client && shareTarget.scopeKey === scopeKey ? <FileSharePanel
        key={`${shareTarget.object.bucket}:${shareTarget.object.key}`} client={client} object={shareTarget.object}
        close={() => scope.setShareTarget(undefined)}
      /> : null}
      {message ? <div role="status" aria-live="polite"><IrisAlert tone={message.tone}>{message.text}</IrisAlert></div> : null}
      {operations.batch.receipt ? <BatchResultsPanel receipt={operations.batch.receipt}
        busy={Boolean(operations.busy) || listing.resource.loading || scope.loadingMore}
        selectableKeys={selection.selectableKeys}
        onSelectFailed={operations.batch.selectFailed} onRefresh={listing.reloadFiles} onClose={operations.batch.close} /> : null}
      <FileDownloadNotice transfer={operations.fileDownload} />
      {listing.resource.loading ? <PageLoading /> : null}
      {listing.resource.error ? <PageError error={listing.resource.error} retry={listing.reloadFiles} /> : null}
      <FileRows scope={scope} listing={listing} operations={operations} selection={selection} navigation={navigation} open={onOpenObject} />
    </section>
  )
}

function FileLocationControls({ client, navigation, reload, busy }: {
  client: VaultClient; navigation: FileNavigation; reload(): void; busy: boolean
}): React.ReactElement {
  const { path, view, deleted, prefix, setPrefix, setView, setDeleted, navigate } = navigation
  return <>
    <PageHeader title="文件" description={view === 'mine' ? '仅列出当前身份拥有且仍有权读取的文件；这是归属筛选，不会改变文件权限。' : '浏览默认存储桶中有权访问的文件，批量管理对象，并从回收站恢复文件。'}
      actions={<IrisButton variant="outline" disabled={busy} onClick={reload}>刷新文件</IrisButton>} />
    <div className="file-workbench-navigation">
    <div className="filter-bar file-view-toolbar" role="group" aria-label="文件视图">
      <IrisButton variant={view === 'all' ? 'solid' : 'outline'} aria-pressed={view === 'all'} onClick={() => setView('all')}>可访问文件</IrisButton>
      <IrisButton variant={view === 'mine' ? 'solid' : 'outline'} aria-pressed={view === 'mine'} onClick={() => setView('mine')}>我的文件</IrisButton>
      <IrisButton variant="outline" onClick={() => navigation.change({ path, view, deleted, find: path })}>Key 前缀查找</IrisButton>
    </div>
    <div className="file-location-summary" aria-label="当前浏览范围">
      <span className="file-location-label">{deleted ? '回收站' : '当前目录'}</span>
      <strong title={path || '根目录'}>{path || '根目录'}</strong>
      <span className="file-location-view">{view === 'mine' ? '我的文件' : '可访问文件'} · default</span>
    </div>
    <form className="filter-bar file-location-form" aria-label="目录跳转" onSubmit={(event) => { event.preventDefault(); navigate(normalizeFolderPath(prefix)) }}>
      <IrisInput aria-label="目录路径" value={prefix} placeholder="目录路径，例如 team/docs/" onChange={(event) => setPrefix(event.target.value)} />
      <label className="deleted-toggle"><IrisSwitch checked={deleted} onChange={setDeleted} /><span>回收站</span></label>
      <IrisButton type="submit" variant="outline">进入</IrisButton>
    </form>
    </div>
    {!deleted ? <div className="files-upload">
      {path !== path.trim() ? <IrisAlert tone="warning">
        当前目录不支持上传：上传前缀会去除空白，可能写入其他 Key。请返回根目录或选择其他目录后上传；当前目录仍可浏览和管理。
      </IrisAlert> : <UploadPanel key={path} client={client} initialPrefix={path} onUploaded={reload} />}
    </div> : null}
  </>
}

function useQuickPreview(scopeToken: object, visibleObjects: readonly VaultObject[], enabled: boolean) {
  const [target, setTarget] = React.useState<{ scopeToken: object; key: string; trigger: HTMLElement }>()
  const active = enabled && target?.scopeToken === scopeToken && visibleObjects.some((object) => object.key === target.key)
    ? target : undefined
  React.useLayoutEffect(() => {
    if (!active && target) setTarget(undefined)
  }, [active, target])
  return {
    activeKey: active?.key,
    open: (key: string, trigger: HTMLElement) => setTarget({ scopeToken, key, trigger }),
    close: () => {
      setTarget(undefined)
      if (active?.trigger.isConnected) active.trigger.focus()
    },
  }
}

function FileRows({ scope, listing, operations, selection, navigation, open }: {
  scope: FileScope; listing: FileListing; operations: FileOperations; selection: FileSelection; navigation: FileNavigation
  open(key: string, deleted: boolean): void
}): React.ReactElement | null {
  const { currentData, displayedPage, folderPaging, resource, reloadFiles } = listing
  const { busy, commands, run, download, batchRestore, batchDelete, batchTag, loadMore } = operations
  const { selected, setSelected, select, visibleObjects, changeFilter } = selection
  const { loadingMore, setShareTarget, client, scopeKey } = scope
  const { deleted, view, path, navigate } = navigation
  const preview = useQuickPreview(scope.scopeToken, visibleObjects, Boolean(displayedPage) && !deleted)
  if (!currentData || !displayedPage) return null
  const previewPanel = preview.activeKey === undefined ? undefined
    : <FileQuickPreview key={preview.activeKey} client={client} objectKey={preview.activeKey} close={preview.close} />
  return <div className="files-stack">
    {folderPaging.listing ? <FolderBrowser
      listing={folderPaging.listing} path={path} allowRecursiveDelete={view === 'all'}
      paging={{ ...folderPaging, reload: reloadFiles }} busy={Boolean(busy) || resource.loading}
      navigate={navigate} create={(path) => run(`folder-create:${path}`, () => commands.createFolder(path))}
      remove={(path) => run(`folder-delete:${path}`, () => commands.removeFolder(path))}
    /> : null}
    {deleted ? <RecycleToolbar keys={[...selected]} busy={Boolean(busy) || resource.loading || loadingMore} clear={() => setSelected(new Set())} restore={batchRestore} />
      : <BatchToolbar keys={[...selected]} busy={Boolean(busy) || resource.loading || loadingMore} clear={() => setSelected(new Set())} applyTags={batchTag} remove={batchDelete} />}
    <FileTable scopeToken={scope.scopeToken} sortMode={scope.sortMode} onSortChange={scope.changeSort}
      page={displayedPage} filter={{ value: scope.filterValue, onChange: changeFilter, objects: visibleObjects }}
      quickPreview={deleted ? undefined : { activeKey: preview.activeKey, open: preview.open, panel: previewPanel }}
      deleted={deleted} selected={selected} busy={Boolean(busy) || resource.loading} loadingMore={loadingMore}
      select={select} open={(key) => open(key, deleted)} download={download}
      share={(object) => setShareTarget({ client, scopeKey, object })}
      remove={(key) => void run(`delete:${key}`, () => commands.removeFile(key))}
      restore={(key) => void run(`restore:${key}`, () => commands.restoreFile(key))} loadMore={loadMore} reload={reloadFiles} />
  </div>
}

function filterFilePage(page: FilePage, prefix: string, deleted: boolean): FilePage {
  return {
    ...page,
    objects: page.objects.filter((item) =>
      item.content_type !== 'application/x-directory' && (deleted || isLiteralDirectFile(item.key, prefix))),
  }
}
