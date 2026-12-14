import { IrisButton, IrisCard } from '@iris-ui-kit/react'

export function RecycleToolbar({ keys, busy, clear, restore }: {
  keys: readonly string[]
  busy: boolean
  clear(): void
  restore(): Promise<void>
}): React.ReactElement | null {
  if (!keys.length) return null
  return <IrisCard variant="outline" header={`已选择 ${keys.length} 个回收站文件`}>
    <div className="batch-toolbar">
      <IrisButton variant="outline" disabled={busy} onClick={() => void restore()}>恢复所选</IrisButton>
      <IrisButton variant="ghost" disabled={busy} onClick={clear}>取消选择</IrisButton>
    </div>
    <p className="muted">逐项恢复最近删除的对象，不恢复任意历史版本；权限、配额和同名文件冲突仍由后端检查。</p>
    <details className="batch-selection">
      <summary>查看已选择的 {keys.length} 个完整 Key</summary>
      <ul className="batch-selected-keys">{keys.map((key) => <li key={key}><code>{key}</code></li>)}</ul>
    </details>
  </IrisCard>
}
