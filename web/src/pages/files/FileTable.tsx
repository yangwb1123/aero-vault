import * as React from 'react'
import { IrisButton, IrisCard, IrisCheckbox } from '@iris-ui-kit/react'
import type { FilePage, VaultObject } from '../../api/vault'
import { FileFilterControl } from './FileFilterControl'
import { isFileFilterActive, type FileFilter } from './fileFilter'
import { describeFileType, exactFileSize, formatFileSize, presentFileTime, type FileKind } from './filePresentation'
import { sortLoadedFiles, type FileSortMode } from './fileSort'
import { FileSortControl } from './FileSortControl'

interface FileTableProps {
  page: FilePage
  filter?: { value: FileFilter; onChange(filter: FileFilter): void; objects: readonly VaultObject[] }
  quickPreview?: { activeKey?: string; panel?: React.ReactNode; open(key: string, trigger: HTMLElement): void }
  deleted: boolean
  selected: Set<string>
  busy: boolean
  loadingMore: boolean
  select(keys: string[], checked: boolean): void
  open(key: string): void
  download(item: VaultObject): void
  share?(item: VaultObject): void
  remove(key: string): void
  restore(key: string): void
  loadMore(): void
  reload(): void
  scopeToken?: object
  sortMode?: FileSortMode
  onSortChange?(mode: FileSortMode): void
}

export function FileTable(props: FileTableProps): React.ReactElement {
  const { page, filter, selected, busy, loadingMore, select } = props
  const sort = useFileSort(props.scopeToken)
  const mode = props.sortMode ?? sort.mode
  const visible = filter?.objects ?? page.objects
  const filtering = Boolean(filter && isFileFilterActive(filter.value))
  const objects = React.useMemo(() => sortLoadedFiles(visible, mode), [visible, mode])
  const keys = React.useMemo(() => visible.map((item) => item.key), [visible])
  const allSelected = keys.length > 0 && keys.every((key) => selected.has(key))
  const selectAllLabel = filtering ? '选择筛选结果' : '选择已加载对象'
  return (
    <IrisCard variant="outline">
      <div className="file-list">
        {filter ? <FileFilterControl value={filter.value} onChange={filter.onChange} disabled={busy || loadingMore} hasMore={page.has_more} /> : null}
        <FileSortControl value={mode} disabled={busy || loadingMore} onChange={props.onSortChange ?? sort.change} hasMore={page.has_more} />
        {props.quickPreview?.panel}
        <div className="table-scroll"><table className="vault-table file-table" aria-label={props.deleted ? '回收站文件' : '文件列表'}>
          <thead><tr>
            <th className="selection-cell"><IrisCheckbox aria-label={selectAllLabel}
              checked={allSelected} disabled={busy || loadingMore || !keys.length} onChange={(checked) => select(keys, checked)} /></th>
            <th><span className="file-key-heading">Key</span><span className="file-select-all-label" aria-hidden="true">{selectAllLabel}</span></th>
            <th>大小</th><th>类型</th><th>更新时间</th><th>操作</th>
          </tr></thead>
          <tbody>{objects.map((item) => <FileRow key={JSON.stringify([item.bucket, item.key])} item={item} {...props} />)}
            {!objects.length ? <tr className="file-empty-row"><td colSpan={6} className="empty-cell"><FileEmpty page={page} deleted={props.deleted} filtering={filtering} /></td></tr> : null}
          </tbody>
        </table></div>
        <FilePagination {...props} matchCount={filtering ? objects.length : undefined} />
      </div>
    </IrisCard>
  )
}

function useFileSort(scopeToken?: object) {
  const [sort, setSort] = React.useState<{ scopeToken?: object; mode: FileSortMode }>({ scopeToken, mode: 'server' })
  React.useLayoutEffect(() => setSort({ scopeToken, mode: 'server' }), [scopeToken])
  const mode: FileSortMode = sort.scopeToken === scopeToken ? sort.mode : 'server'
  return {
    mode,
    change: (mode: FileSortMode) => setSort({ scopeToken, mode }),
  }
}

function FileRow({ item, selected, select, open, busy, ...actions }: FileTableProps & { item: VaultObject }): React.ReactElement {
  const type = describeFileType(item.content_type, item.key)
  const time = presentFileTime(item.updated_at)
  return <tr className={selected.has(item.key) ? 'file-row is-selected' : 'file-row'} aria-selected={selected.has(item.key)}>
    <td className="selection-cell"><IrisCheckbox aria-label={`选择 ${item.key}`} checked={selected.has(item.key)} disabled={busy} onChange={(checked) => select([item.key], checked)} /></td>
    <td className="file-identity-cell"><div className="file-identity">
      <FileTypeIcon kind={type.kind} />
      <div className="file-identity-text"><button type="button" className="file-key" title={item.key} aria-label={`打开 ${item.key}`} disabled={busy} onClick={() => open(item.key)}><strong>{item.key}</strong></button>
        <span className="file-bucket">{item.bucket}</span>
      </div>
    </div></td>
    <td className="file-size-cell" data-label="大小" title={exactFileSize(item.size)}>{formatFileSize(item.size)}</td>
    <td className="file-type-cell" data-label="类型" title={item.content_type || 'application/octet-stream'}>{type.label}</td>
    <td className="file-time-cell" data-label="更新时间"><time dateTime={time.dateTime} title={time.title}>{time.label}</time></td>
    <td className="file-row-actions"><div className="file-action-buttons"><FileActions item={item} busy={busy} open={open} {...actions} /></div></td>
  </tr>
}

type FileActionsProps = Pick<FileTableProps, 'busy' | 'open' | 'deleted' | 'restore' | 'download' | 'share' | 'remove' | 'quickPreview'> & { item: VaultObject }

function FileActions({ item, busy, open, deleted, restore, download, share, remove, quickPreview }: FileActionsProps): React.ReactElement {
  return <>
    <IrisButton size="sm" variant="ghost" disabled={busy} onClick={() => open(item.key)}>详情</IrisButton>
    {deleted ? <IrisButton size="sm" variant="ghost" disabled={busy} onClick={() => restore(item.key)}>恢复</IrisButton> : <>
      {quickPreview ? <IrisButton size="sm" variant="ghost" disabled={busy} aria-label={`预览 ${item.key}`}
        aria-expanded={quickPreview.activeKey === item.key} onClick={(event) => quickPreview.open(item.key, event.currentTarget)}>预览</IrisButton> : null}
      <IrisButton size="sm" variant="ghost" disabled={busy} onClick={() => download(item)}>下载</IrisButton>
      {share ? <IrisButton size="sm" variant="ghost" disabled={busy} onClick={() => share(item)}>分享</IrisButton> : null}
      <IrisButton size="sm" variant="ghost" disabled={busy} onClick={() => { if (window.confirm(`软删除 ${item.key}？`)) remove(item.key) }}>删除</IrisButton>
    </>}
  </>
}

function FilePagination({ page, busy, loadingMore, loadMore, reload, matchCount }: FileTableProps & { matchCount?: number }): React.ReactElement {
  const count = matchCount === undefined ? `已加载 ${page.objects.length} 个匹配文件`
    : `筛选匹配 ${matchCount} / ${page.objects.length} 个已加载文件`
  return <div className="file-list-footer">
    <p className="file-list-status" role="status" aria-live="polite">{count}{page.has_more ? '（仍有页面未加载）' : '（本次列表已加载完毕）'}</p>
    <div className="file-list-controls">
      {page.has_more && page.next_marker ? <IrisButton variant="outline" size="sm" disabled={busy || loadingMore} loading={loadingMore} onClick={loadMore}>加载更多</IrisButton> : null}
      {page.has_more && !page.next_marker ? <span className="muted">后续页面游标不可用</span> : null}
      <IrisButton variant="outline" size="sm" disabled={busy || loadingMore} onClick={reload}>{page.has_more && !page.next_marker ? '重新加载' : '刷新列表'}</IrisButton>
    </div>
  </div>
}

function FileEmpty({ page, deleted, filtering }: { page: FilePage; deleted: boolean; filtering: boolean }): React.ReactElement {
  if (filtering) return <div className="file-empty"><FileTypeIcon kind="file" />
    <p>已加载文件中没有符合筛选条件的结果</p>
    <span>{page.has_more && page.next_marker ? '可清除筛选或继续加载更多文件。' : '可调整筛选条件或清除筛选。'}</span>
  </div>
  const message = !page.has_more ? deleted ? '回收站为空（没有匹配文件）' : '没有匹配文件'
    : page.next_marker ? '已加载页面中暂无匹配文件，请继续加载。' : '列表尚未加载完整，请重新加载后重试。'
  const guidance = page.has_more ? '当前结果尚未完整，继续加载或重新读取列表。' : deleted
    ? '当前范围没有可恢复的文件；可返回活动文件视图继续浏览。'
    : '当前范围暂无可显示的文件，可上传文件或切换目录与视图。'
  return <div className="file-empty"><FileTypeIcon kind="file" /><p>{message}</p><span>{guidance}</span></div>
}

const typeMarks: Partial<Record<FileKind, string>> = {
  image: 'M8 15l3-3 2 2 2-2 3 3 M9 9h.01',
  sheet: 'M8 10h8M8 13h8M8 16h8M11 10v6',
  audio: 'M10 16a2 2 0 1 1-2-2h2V9l6-1v6a2 2 0 1 1-2-2h2',
  video: 'M9 10l6 3-6 3z',
  archive: 'M11 8h2M11 11h2M11 14h2M11 17h2',
  code: 'M10 11l-2 2 2 2M14 11l2 2-2 2',
}

function FileTypeIcon({ kind }: { kind: FileKind }): React.ReactElement {
  return <span className={`file-type-icon file-type-icon-${kind}`} aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" focusable="false">
      <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5" />
      <path d={typeMarks[kind] ?? 'M8 12h8M8 15h6'} />
    </svg>
  </span>
}
