import * as React from 'react'
import type { VaultClient } from '../../api/vault'
import { failedBatchKeys, normalizeBatchResults, uniqueBatchKeys, unknownBatchResults, type BatchReceipt } from './batchResults'
import { restoreSelection } from './restoreSelection'

interface BatchActionOptions {
  client: VaultClient
  scopeKey: string
  selected: ReadonlySet<string>
  disabled: boolean
  deleted: boolean
  beginAction(): () => boolean
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>
  setBusy(value: string): void
  clearMessage(): void
  reload(): void
}

interface BatchSnapshot {
  operation: BatchReceipt['operation']
  keys: string[]
  tags?: Record<string, string>
}

function confirmation(snapshot: BatchSnapshot): string {
  const keys = snapshot.keys.map((key) => JSON.stringify(key)).join('\n')
  if (snapshot.operation === 'delete') return `将选中的 ${snapshot.keys.length} 个对象移入回收站？\n\n完整 Key：\n${keys}`
  if (snapshot.operation === 'restore') return `恢复选中的 ${snapshot.keys.length} 个文件？已有同名活动文件时，服务端会拒绝恢复。\n\n完整 Key：\n${keys}`
  return `为选中的 ${snapshot.keys.length} 个对象替换全部标签？\n` +
    `提交标签：${JSON.stringify(snapshot.tags)}\n` +
    `警告：替换全部标签；未列出的旧标签将被移除。\n\n完整 Key：\n${keys}`
}

function useBatchScope(client: VaultClient, scopeKey: string) {
  const owner = React.useMemo(() => ({ active: true }), [client, scopeKey])
  const inFlight = React.useRef<{ owner: typeof owner }>()
  const [result, setResult] = React.useState<{ owner: typeof owner; receipt: BatchReceipt }>()
  React.useLayoutEffect(() => {
    owner.active = true
    setResult(undefined)
    return () => {
      owner.active = false
      if (inFlight.current?.owner === owner) inFlight.current = undefined
    }
  }, [owner])
  return { owner, inFlight, result, setResult }
}

async function requestBatchRows(client: VaultClient, snapshot: BatchSnapshot, isCurrent: () => boolean) {
  try {
    const { operation, keys } = snapshot
    if (operation === 'restore') return await restoreSelection(client, keys, isCurrent)
    const raw = operation === 'delete'
      ? await client.batchDeleteFiles([...keys])
      : await client.batchTagFiles([...keys], { ...snapshot.tags })
    return normalizeBatchResults(operation, keys, raw)
  } catch (reason) {
    return unknownBatchResults(snapshot.keys, reason)
  }
}

export function useBatchActions(options: BatchActionOptions) {
  const { client, scopeKey } = options
  const { owner, inFlight, result, setResult } = useBatchScope(client, scopeKey)
  const run = async (snapshot: BatchSnapshot): Promise<void> => {
    if (options.deleted !== (snapshot.operation === 'restore')) return
    if (options.disabled || !owner.active || inFlight.current || !snapshot.keys.length) return
    const attempt = { owner }
    inFlight.current = attempt
    try {
      if (!window.confirm(confirmation(snapshot)) || !owner.active) return
      const actionCurrent = options.beginAction()
      const isCurrent = () => owner.active && inFlight.current === attempt && actionCurrent()
      setResult(undefined)
      options.setBusy(`batch-${snapshot.operation}`)
      options.clearMessage()
      const rows = await requestBatchRows(client, snapshot, isCurrent)
      if (!isCurrent()) return
      const receipt: BatchReceipt = { operation: snapshot.operation, keys: [...snapshot.keys],
        ...(snapshot.tags ? { tags: { ...snapshot.tags } } : {}), rows }
      setResult({ owner, receipt })
      const remaining = snapshot.operation === 'restore' ? failedBatchKeys(rows) : rows.filter((row) => row.status !== 'success').map((row) => row.key)
      options.setSelected(new Set(remaining))
      options.setBusy('')
      options.reload()
    } finally {
      if (inFlight.current === attempt) inFlight.current = undefined
    }
  }

  const receipt = result?.owner === owner && owner.active ? result.receipt : undefined
  return {
    receipt,
    remove: () => run({ operation: 'delete', keys: uniqueBatchKeys([...options.selected]) }),
    restore: () => run({ operation: 'restore', keys: uniqueBatchKeys([...options.selected]) }),
    applyTags: (key: string, value: string) => key.trim()
      ? run({ operation: 'tag', keys: uniqueBatchKeys([...options.selected]), tags: { [key.trim()]: value } })
      : Promise.resolve(),
    selectFailed: () => {
      if (!options.disabled && owner.active && !inFlight.current && receipt) options.setSelected(new Set(failedBatchKeys(receipt.rows)))
    },
    close: () => { if (!options.disabled && owner.active && !inFlight.current) setResult(undefined) },
  }
}
