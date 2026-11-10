import * as React from 'react'
import { IrisBadge, IrisCard } from '@iris-ui-kit/react'
import type { VaultClient, VaultSession, VaultUsage } from '../api/vault'
import { PageError, PageHeader, PageLoading } from '../components/Page'
import { useResource } from '../hooks/useResource'
import { fileLocationRoute, type FileLocation } from './files/fileLocation'

const formatBytes = (value: number): string => {
  if (!Number.isFinite(value) || value <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const unit = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1)
  return `${(value / 1024 ** unit).toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

export function OverviewPage({ client }: { client: VaultClient }): React.ReactElement {
  const load = React.useCallback(
    async () => {
      const [session, usage, buckets] = await Promise.all([
        client.getSession(),
        client.getUsage(),
        client.listBuckets(),
      ])
      return { session, usage, buckets }
    },
    [client],
  )
  const resource = useResource(load)
  if (resource.loading) return <PageLoading />
  if (resource.error) return <PageError error={resource.error} retry={resource.reload} />
  const { session, usage, buckets } = resource.data!

  return (
    <section className="overview-page">
      <PageHeader title="空间概览" description="从日常文件开始，上传资料、查找文件，或找回误删的文件。" />
      <OverviewLinks />
      <p className="muted overview-scope">文件浏览桶：<strong>default（固定）</strong>。文件与回收站仅浏览当前租户的默认桶；此处可见桶列表不切换文件浏览范围。</p>
      <OverviewUsage usage={usage} bucketCount={buckets.length} />
      <div className="overview-details">
        <IrisCard variant="outline" header="第一次使用">
          <ol className="overview-guide">
            <li><strong>进入目录</strong><span>打开文件工作台，选择存放资料的位置。</span></li>
            <li><strong>上传文件</strong><span>选择本地文件，查看上传结果与文件列表。</span></li>
            <li><strong>继续处理</strong><span>打开文件详情，按需预览、下载或分享。</span></li>
          </ol>
        </IrisCard>
        <SessionCard session={session} />
      </div>
    </section>
  )
}

const overviewLinks: { title: string; description: string; action: string; location: FileLocation }[] = [
  { title: '文件工作台', description: '浏览目录、上传资料，处理日常文件。', action: '打开文件工作台',
    location: { path: '', view: 'all', deleted: false } },
  { title: '前缀查找', description: '按文件路径或名称开头定位资料。', action: '按前缀查找',
    location: { path: '', view: 'all', deleted: false, find: '' } },
  { title: '回收站', description: '查看已删除的文件，选择需要恢复的项目。', action: '打开回收站',
    location: { path: '', view: 'all', deleted: true } },
]

function OverviewLinks(): React.ReactElement {
  return (
    <nav className="overview-links" aria-label="文件快捷入口">
      {overviewLinks.map(({ title, description, action, location }, index) => (
        <a key={title} className="overview-link" href={`#/${encodeURIComponent(fileLocationRoute(location))}`}>
          <span className="overview-link-number" aria-hidden="true">0{index + 1}</span>
          <h2>{title}</h2>
          <p>{description}</p>
          <span className="overview-link-action">{action}<span aria-hidden="true"> →</span></span>
        </a>
      ))}
    </nav>
  )
}

function OverviewUsage({ usage, bucketCount }: { usage: VaultUsage; bucketCount: number }): React.ReactElement {
  return (
    <div className="metric-grid overview-usage" role="group" aria-label="存储用量">
      <QuotaCard title="已用空间" used={usage.used_bytes} limit={usage.max_bytes} format={formatBytes} />
      <QuotaCard title="对象数量" used={usage.used_objects} limit={usage.max_objects} format={String} />
      <IrisCard variant="outline" header="存储桶">
        <div className="metric-value">{bucketCount}</div>
        <div className="metric-label">当前租户可见</div>
      </IrisCard>
    </div>
  )
}

function QuotaCard({ title, used, limit, format }: {
  title: string; used: number; limit: number; format(value: number): string
}): React.ReactElement {
  const bounded = Number.isFinite(limit) && limit > 0
  const percent = bounded ? Math.round((used / limit) * 1000) / 10 : 0
  const exceeded = bounded && used > limit
  return (
    <IrisCard variant="outline" header={title}>
      <div className="metric-value">{format(used)}</div>
      <div className="metric-label">{bounded ? `上限 ${format(limit)}` : '未设置上限'}</div>
      {bounded ? <div className={`overview-quota${exceeded ? ' overview-quota-exceeded' : ''}`}>
        <progress aria-label={`${title}使用进度`} max={limit} value={Math.min(Math.max(used, 0), limit)}
          aria-valuetext={`${format(used)} / ${format(limit)}，已使用 ${percent}%`} />
        <span>已使用 {percent}%{exceeded ? ' · 已超出上限' : ''}</span>
      </div> : null}
    </IrisCard>
  )
}

function SessionCard({ session }: { session: VaultSession }): React.ReactElement {
  return (
    <IrisCard variant="outline" header="服务端会话">
      <div className="status-row">
        <span>认证状态</span>
        <IrisBadge tone={session.authenticated ? 'success' : 'warning'}>
          {session.authenticated ? '已认证' : '匿名会话'}
        </IrisBadge>
      </div>
      <div className="status-row"><span>主体</span><strong>{session.subject_id || 'anonymous'}</strong></div>
      <div className="status-row"><span>服务端租户</span><strong>{session.tenant_id}</strong></div>
      <div className="status-row"><span>主体类型</span><strong>{session.principal_kind}</strong></div>
      <div className="status-row"><span>Scopes</span><strong>{session.scopes.join(', ') || '—'}</strong></div>
    </IrisCard>
  )
}
