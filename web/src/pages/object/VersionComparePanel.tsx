import * as React from 'react'
import { IrisButton, IrisCard } from '@iris-ui-kit/react'
import type { ObjectVersion } from '../../api/objects'
import type { VaultClient } from '../../api/vault'
import { availableComparisonVersions, comparisonAvailable, makeVersionComparison, type VersionComparison } from './versionComparison'
import { VersionCompareDetails } from './VersionCompareDetails'

interface CompareOwner { active: boolean }
interface CompareSelection {
  owner: CompareOwner
  leftID: string
  rightID: string
  pair?: VersionComparison
}

function emptySelection(owner: CompareOwner): CompareSelection {
  return { owner, leftID: '', rightID: '' }
}

function useComparisonSelection(client: VaultClient, objectKey: string, versions: readonly ObjectVersion[], onStart?: () => void) {
  const owner = React.useMemo(() => ({ active: true }), [client, objectKey])
  const [selection, setSelection] = React.useState(() => emptySelection(owner))
  const eligible = React.useMemo(() => availableComparisonVersions(versions), [versions])
  const current = selection.owner === owner ? selection : emptySelection(owner)
  const pair = current.pair && comparisonAvailable(versions, current.pair) ? current.pair : undefined
  React.useLayoutEffect(() => {
    owner.active = true
    setSelection(emptySelection(owner))
    return () => { owner.active = false }
  }, [owner])
  React.useLayoutEffect(() => {
    const has = (id: string) => eligible.some((version) => version.version_id === id)
    setSelection((previous) => {
      if (previous.owner !== owner) return previous
      const leftID = has(previous.leftID) ? previous.leftID : ''
      const rightID = has(previous.rightID) ? previous.rightID : ''
      const pair = previous.pair && comparisonAvailable(versions, previous.pair) ? previous.pair : undefined
      return leftID === previous.leftID && rightID === previous.rightID && pair === previous.pair
        ? previous : { owner, leftID, rightID, pair }
    })
  }, [eligible, owner, versions])
  const change = (side: 'left' | 'right', id: string) => {
    if (owner.active) setSelection((previous) => owner.active
      ? { ...(previous.owner === owner ? previous : emptySelection(owner)), [`${side}ID`]: id, pair: undefined }
      : previous)
  }
  const start = () => {
    const next = makeVersionComparison(versions, current.leftID, current.rightID)
    if (!owner.active || pair || !next) return
    setSelection({ ...current, pair: next })
    onStart?.()
  }
  const close = () => {
    if (owner.active) setSelection((previous) => previous.owner === owner ? { ...previous, pair: undefined } : previous)
  }
  return { eligible, current, pair, change, start, close,
    ready: Boolean(makeVersionComparison(versions, current.leftID, current.rightID)) }
}

export function VersionComparePanel({ client, objectKey, versions, onCompareStart }: {
  client: VaultClient
  objectKey: string
  versions: readonly ObjectVersion[]
  onCompareStart?(): void
}): React.ReactElement {
  const compare = useComparisonSelection(client, objectKey, versions, onCompareStart)
  return <section className="version-comparison" aria-label="双版本并排查看">
    <IrisCard variant="outline" header="双版本并排查看">
      <p className="muted">选择两个不同版本，查看属性和预览片段；这是并排查看，不进行完整内容差异分析，也不会恢复或覆盖文件。</p>
      <div className="version-comparison-controls">
        {(['left', 'right'] as const).map((side) => <label className="version-compare-field" key={side}>
          <span>{side === 'left' ? '左侧版本' : '右侧版本'}</span>
          <select aria-label={side === 'left' ? '左侧版本' : '右侧版本'} value={compare.current[`${side}ID`]}
            onChange={(event) => compare.change(side, event.target.value)}>
            <option value="">请选择版本</option>
            {compare.eligible.map((version) => <option key={version.version_id} value={version.version_id}>{version.version_id}</option>)}
          </select>
        </label>)}
        <IrisButton variant="outline" disabled={!compare.ready || Boolean(compare.pair)} onClick={compare.start}>并排查看</IrisButton>
        {compare.pair ? <IrisButton variant="ghost" onClick={compare.close}>关闭并排查看</IrisButton> : null}
      </div>
      <p className="muted">文本预览请求前 4 KiB；JPEG 使用所选版本的受限缩略图。预览片段不代表完整文件内容。</p>
    </IrisCard>
    {compare.pair ? <VersionCompareDetails client={client} objectKey={objectKey} comparison={compare.pair} /> : null}
  </section>
}
