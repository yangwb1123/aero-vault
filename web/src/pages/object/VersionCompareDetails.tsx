import { IrisBadge, IrisCard } from '@iris-ui-kit/react'
import type { ObjectVersion } from '../../api/objects'
import type { VaultClient } from '../../api/vault'
import { exactFileSize, formatFileSize, presentFileTime } from '../files/filePresentation'
import { PreviewPanel } from './PreviewPanel'
import type { VersionComparison } from './versionComparison'

export function VersionCompareDetails({ client, objectKey, comparison }: {
  client: VaultClient
  objectKey: string
  comparison: VersionComparison
}): React.ReactElement {
  return <section className="version-comparison" aria-label="双版本并排查看结果">
    <p className="muted">以下属性来自本次版本列表。两侧独立读取所选版本，一侧失败可单独重试；这不是完整内容差异分析。</p>
    <div className="version-comparison-grid">
      <ComparisonColumn side="左侧" version={comparison.left} client={client} objectKey={objectKey} />
      <ComparisonColumn side="右侧" version={comparison.right} client={client} objectKey={objectKey} />
    </div>
  </section>
}

function ComparisonColumn({ side, version, client, objectKey }: {
  side: string; version: ObjectVersion; client: VaultClient; objectKey: string
}): React.ReactElement {
  const time = presentFileTime(version.updated_at)
  return <section className="version-comparison-column" aria-label={`${side}版本内容`}>
    <IrisCard variant="outline" header={<strong>{side}版本属性</strong>}>
      <dl className="version-comparison-properties">
        <div><dt>Version ID</dt><dd><code>{version.version_id}</code></dd></div>
        <div><dt>大小</dt><dd title={exactFileSize(version.size)}>{formatFileSize(version.size)} <span className="muted">（{exactFileSize(version.size)}）</span></dd></div>
        <div><dt>ETag</dt><dd><code>{version.etag || '未提供'}</code></dd></div>
        <div><dt>类型</dt><dd><code>{version.content_type || '未提供'}</code></dd></div>
        <div><dt>更新时间</dt><dd><time dateTime={time.dateTime} title={time.title}>{version.updated_at || '未提供'}</time></dd></div>
        <div><dt>列表状态</dt><dd><IrisBadge tone={version.deleted_at ? 'warning' : 'neutral'}>{version.deleted_at ? '已软删除版本' : '内容版本'}</IrisBadge></dd></div>
        {version.locked_until ? <div><dt>保留锁定至</dt><dd>{version.locked_until}</dd></div> : null}
      </dl>
    </IrisCard>
    <PreviewPanel key={version.version_id} client={client} objectKey={objectKey} versionID={version.version_id} />
  </section>
}
