import { IrisAlert, IrisBadge, IrisButton, IrisCard } from '@iris-ui-kit/react'
import { failedBatchKeys, type BatchReceipt, type BatchResultRow } from './batchResults'

interface BatchResultsPanelProps {
  receipt: BatchReceipt
  busy: boolean
  selectableKeys?: ReadonlySet<string>
  onSelectFailed(): void
  onRefresh(): void
  onClose(): void
}

const statusLabels: Record<BatchResultRow['status'], string> = {
  success: '已确认成功', failed: '服务端报告失败', unknown: '结果未确认',
}

const titles: Record<BatchReceipt['operation'], string> = {
  delete: '批量软删除结果', tag: '批量标签替换结果', restore: '批量恢复结果',
}

export function BatchResultsPanel({ receipt, busy, selectableKeys, onSelectFailed, onRefresh, onClose }: BatchResultsPanelProps): React.ReactElement {
  const counts = { success: 0, failed: 0, unknown: 0 }
  receipt.rows.forEach((row) => counts[row.status]++)
  const restoring = receipt.operation === 'restore'
  const hasSelectableFailure = failedBatchKeys(receipt.rows).some((key) => !selectableKeys || selectableKeys.has(key))
  return <section className="batch-results" aria-label="批量操作结果">
    <IrisCard variant="outline" header={titles[receipt.operation]}>
      <p className="batch-result-summary" role="status" aria-live="polite">
        {restoring ? `已恢复 ${counts.success} 个文件，${counts.failed} 个失败，${counts.unknown} 个结果未确认。`
          : `本次 ${receipt.keys.length} 个对象：已确认成功 ${counts.success} 个，服务端报告失败 ${counts.failed} 个，结果未确认 ${counts.unknown} 个。`}
      </p>
      {receipt.tags ? <div className="batch-tag-snapshot"><span>本次提交的完整标签集合</span><pre>{JSON.stringify(receipt.tags, null, 2)}</pre></div> : null}
      {counts.unknown ? <IrisAlert tone="warning">
        {restoring ? '结果未确认的文件已取消选择。恢复可能已经生效，请在活动文件和回收站核对后再决定是否重试。'
          : '部分结果尚未确认，请先刷新列表或打开对象详情核对。请求可能已经生效，不会自动重试；列表刷新本身不能确认标签内容。'}
      </IrisAlert> : null}
      <p className="muted">以下是本次请求的结果记录。选择失败项、刷新或关闭结果不会重新发送批量操作；关闭不会撤销已生效的操作。</p>
      <ul className="batch-result-list" aria-label="逐项操作结果">{receipt.rows.map((row) =>
        <li className="batch-result-row" key={row.key}>
          <code className="batch-result-key">{row.key}</code>
          <IrisBadge tone={row.status === 'success' ? 'success' : row.status === 'failed' ? 'danger' : 'warning'}>{statusLabels[row.status]}</IrisBadge>
          {row.message ? <p className="batch-result-reason">{row.message}</p> : null}
        </li>)}</ul>
      <div className="batch-result-actions">
        <IrisButton variant="outline" disabled={busy || !hasSelectableFailure} onClick={onSelectFailed}>
          {selectableKeys ? '选择筛选结果中的失败项' : '选择服务端报告失败项'}
        </IrisButton>
        <IrisButton variant="outline" disabled={busy} onClick={onRefresh}>刷新列表核对</IrisButton>
        <IrisButton variant="ghost" disabled={busy} onClick={onClose}>关闭结果</IrisButton>
      </div>
    </IrisCard>
  </section>
}
