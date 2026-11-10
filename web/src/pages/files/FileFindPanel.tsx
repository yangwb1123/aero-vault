import * as React from 'react'
import { IrisButton, IrisInput, IrisSwitch } from '@iris-ui-kit/react'
import type { VaultClient } from '../../api/vault'
import { PageError, PageHeader } from '../../components/Page'
import { useFileFind } from '../../hooks/useFileFind'
import { fileLocationRoute, type FileLocation } from './fileLocation'
import { FileFindResults } from './FileFindResults'
import { FileDownloadNotice } from './FileDownloadNotice'
import { FileSharePanel } from './FileSharePanel'
import { useFindActions } from './useFindActions'

function useFindInput(client: VaultClient, location: FileLocation) {
  const saved = location.find ?? ''
  const [draft, setDraft] = React.useState({ saved, value: saved })
  const query = draft.saved === saved ? draft.value : saved
  React.useLayoutEffect(() => { setDraft({ saved, value: saved }) }, [saved, client])
  return { query, edit: (value: string) => setDraft({ saved, value }) }
}

export function FileFindPanel({ client, location, change, open }: {
  client: VaultClient; location: FileLocation; change(location: FileLocation): void
  open(key: string, deleted: boolean): void
}): React.ReactElement {
  const { query, edit } = useFindInput(client, location)
  const find = useFileFind(client, query, location.deleted, location.view)
  const actions = useFindActions(client, location, query)
  const [routeError, setRouteError] = React.useState<Error>()
  React.useLayoutEffect(() => { setRouteError(undefined) }, [client, query, location.view, location.deleted])
  const changeScope = (next: FileLocation) => { actions.reset(); change(next) }
  const submit = () => {
    try {
      const next = { path: location.path, view: location.view, deleted: location.deleted, find: query }
      fileLocationRoute(next)
      if (new URLSearchParams({ prefix: query }).get('prefix') !== query) throw new Error('Key 前缀包含不可用字符。')
      changeScope(next)
      setRouteError(undefined)
      find.start()
    } catch (reason) {
      setRouteError(reason instanceof Error ? reason : new Error('查找位置不可用。'))
    }
  }
  const openResult = (key: string) => {
    actions.reset()
    try { open(key, location.deleted) } catch (reason) {
      setRouteError(reason instanceof Error ? reason : new Error('对象位置不可用，请返回目录浏览。'))
    }
  }
  return <section>
    <PageHeader title="Key 前缀查找" description="在 default 桶内跨子目录查找：区分大小写的字面 Key 前缀匹配，非子串或全文搜索，不使用 AI。每次操作只读取一个服务端页面，不自动遍历。" />
    <FindScope location={location} query={query} change={changeScope} />
    <form className="filter-bar" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <IrisInput aria-label="字面 Key 前缀" value={query} maxLength={4096}
        placeholder="完整 Key 的起始字符；空前缀匹配全桶" onChange={(event) => { actions.reset(); edit(event.target.value) }} />
      <IrisButton type="submit" disabled={find.loading} loading={find.loading}>查找</IrisButton>
    </form>
    <p className="muted">保留空白、斜线、百分号和大小写，不自动补目录斜线。仅显示服务端允许读取的对象；归属筛选不是授权。</p>
    {routeError ? <PageError error={routeError} retry={submit} /> : null}
    {find.error ? <PageError error={find.error} retry={() => { actions.reset(); find.retry() }} /> : null}
    {actions.shareTarget ? <FileSharePanel client={client} object={actions.shareTarget} close={actions.closeShare} /> : null}
    <FileDownloadNotice transfer={actions.transfer} />
    <FileFindResults find={find} disabled={query !== location.find} open={openResult} deleted={location.deleted}
      busy={Boolean(actions.transfer.pending)} download={actions.download} share={actions.share} />
  </section>
}

function FindScope({ location, query, change }: {
  location: FileLocation; query: string; change(location: FileLocation): void
}): React.ReactElement {
  const { path, view, deleted } = location
  return <div className="filter-bar" role="group" aria-label="查找范围">
    <IrisButton variant={view === 'all' ? 'solid' : 'outline'} aria-pressed={view === 'all'}
      onClick={() => change({ path, view: 'all', deleted, find: query })}>可访问文件</IrisButton>
    <IrisButton variant={view === 'mine' ? 'solid' : 'outline'} aria-pressed={view === 'mine'}
      onClick={() => change({ path, view: 'mine', deleted, find: query })}>我的文件</IrisButton>
    <label className="deleted-toggle"><IrisSwitch checked={deleted}
      onChange={(deleted) => change({ path, view, deleted, find: query })} /><span>回收站</span></label>
    <IrisButton variant="outline" onClick={() => change({ path, view, deleted })}>返回目录浏览</IrisButton>
  </div>
}
