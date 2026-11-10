import { IrisButton, IrisCard } from '@iris-ui-kit/react'
import type { useFileFind } from '../../hooks/useFileFind'
import type { VaultObject } from '../../api/vault'
import { describeFileType, exactFileSize, formatFileSize, presentFileTime } from './filePresentation'

type Find = ReturnType<typeof useFileFind>

function findSummary(find: Find): string {
  if (!find.pages) return find.loading ? '正在读取一页文件…' : find.error ? '查找未完成。' :
    '尚未查找。点击查找读取第一页；返回此位置后也需显式查找。'
  if (find.hasMore) return `已加载 ${find.pages} 页、${find.objects.length} 个匹配文件（仍有页面未加载）。`
  return `当前前缀已遍历完毕：${find.pages} 页、${find.objects.length} 个匹配文件。`
}

export function FileFindResults({ find, open, disabled, deleted = false, busy = false, download, share }: {
  find: Find; open(key: string): void; disabled: boolean
  deleted?: boolean; busy?: boolean
  download?(object: VaultObject): void; share?(object: VaultObject): void
}): React.ReactElement {
  return <IrisCard variant="outline">
    <p role="status">{findSummary(find)}</p>
    {find.pages > 0 ? <div className="table-scroll"><table className="vault-table find-results-table" aria-label="前缀查找结果">
      <thead><tr><th>Key</th><th>大小</th><th>类型</th><th>更新时间</th><th>操作</th></tr></thead>
      <tbody>{find.objects.map((item) => {
        const time = presentFileTime(item.updated_at)
        return <tr key={JSON.stringify([item.bucket, item.key])}>
          <td className="find-result-key"><strong style={{ whiteSpace: 'pre-wrap' }}>{item.key}</strong><div className="muted">{item.bucket}</div></td>
          <td data-label="大小" title={exactFileSize(item.size)}>{formatFileSize(item.size)}</td>
          <td data-label="类型" title={item.content_type || 'application/octet-stream'}>{describeFileType(item.content_type, item.key).label}</td>
          <td data-label="更新时间"><time dateTime={time.dateTime} title={time.title}>{time.label}</time></td>
          <td className="find-result-actions"><div>
            <IrisButton size="sm" variant="ghost" disabled={disabled || find.loading || busy} onClick={() => open(item.key)}>详情</IrisButton>
            {!deleted && download ? <IrisButton size="sm" variant="ghost" disabled={disabled || find.loading || busy} onClick={() => download(item)}>下载</IrisButton> : null}
            {!deleted && share ? <IrisButton size="sm" variant="ghost" disabled={disabled || find.loading || busy} onClick={() => share(item)}>分享</IrisButton> : null}
          </div></td>
        </tr>
      })}{!find.objects.length ? <tr><td colSpan={5} className="empty-cell">
        {find.hasMore ? '已加载页面中暂无匹配文件，仍有页面未加载。' : '没有匹配文件（当前前缀已遍历完毕）。'}
      </td></tr> : null}</tbody>
    </table></div> : null}
    {find.hasMore && !find.blocked ? <IrisButton variant="outline" disabled={find.loading}
      loading={find.loading} onClick={find.loadMore}>加载下一页</IrisButton> : null}
  </IrisCard>
}
