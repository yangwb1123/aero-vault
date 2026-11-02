import { IrisButton, IrisCard } from '@iris-ui-kit/react'
import type { useFileFind } from '../../hooks/useFileFind'

type Find = ReturnType<typeof useFileFind>

function findSummary(find: Find): string {
  if (!find.pages) return find.loading ? '正在读取一页文件…' : find.error ? '查找未完成。' :
    '尚未查找。点击查找读取第一页；返回此位置后也需显式查找。'
  if (find.hasMore) return `已加载 ${find.pages} 页、${find.objects.length} 个匹配文件（仍有页面未加载）。`
  return `当前前缀已遍历完毕：${find.pages} 页、${find.objects.length} 个匹配文件。`
}

export function FileFindResults({ find, open, disabled }: {
  find: Find; open(key: string): void; disabled: boolean
}): React.ReactElement {
  return <IrisCard variant="outline">
    <p role="status">{findSummary(find)}</p>
    {find.pages > 0 ? <div className="table-scroll"><table className="vault-table">
      <thead><tr><th>Key</th><th>类型</th><th>操作</th></tr></thead>
      <tbody>{find.objects.map((item) => <tr key={JSON.stringify([item.bucket, item.key])}>
        <td><strong style={{ whiteSpace: 'pre-wrap' }}>{item.key}</strong><div className="muted">{item.bucket}</div></td>
        <td>{item.content_type || 'application/octet-stream'}</td>
        <td><IrisButton size="sm" variant="ghost" disabled={disabled || find.loading}
          onClick={() => open(item.key)}>详情</IrisButton></td>
      </tr>)}{!find.objects.length ? <tr><td colSpan={3} className="empty-cell">
        {find.hasMore ? '已加载页面中暂无匹配文件，仍有页面未加载。' : '没有匹配文件（当前前缀已遍历完毕）。'}
      </td></tr> : null}</tbody>
    </table></div> : null}
    {find.hasMore && !find.blocked ? <IrisButton variant="outline" disabled={find.loading}
      loading={find.loading} onClick={find.loadMore}>加载下一页</IrisButton> : null}
  </IrisCard>
}
