import * as React from 'react'
import { IrisBadge, IrisButton } from '@iris-ui-kit/react'
import type { VaultClient } from '../../api/vault'
import { PageHeader } from '../../components/Page'
import { useObjectDownload } from '../../hooks/useObjectDownload'
import { runGuardedNavigation } from '../../navigationGuard'
import { FileDownloadNotice } from '../files/FileDownloadNotice'
import { ObjectKeyCopyButton } from './ObjectKeyCopyButton'

export function ObjectReadHeader({ client, objectKey, deleted, onBack }: {
  client: VaultClient
  objectKey: string
  deleted: boolean
  onBack(): void
}): React.ReactElement {
  const owner = React.useMemo(() => ({ active: true }), [client, objectKey, deleted])
  const currentOwner = React.useRef(owner)
  currentOwner.current = owner
  React.useLayoutEffect(() => {
    owner.active = true
    return () => { owner.active = false }
  }, [owner])
  const transfer = useObjectDownload(client, JSON.stringify([objectKey, deleted]))
  const download = () => {
    if (!owner.active || currentOwner.current !== owner || deleted) return
    void transfer.download({ key: objectKey })
  }
  return <div className="object-read-header">
    <PageHeader title={objectKey} description="管理对象标签、元数据、版本、分享、直接权限规则与合规状态。"
      actions={<>
        <IrisBadge tone={deleted ? 'warning' : 'success'}>{deleted ? '已软删除' : '活动对象'}</IrisBadge>
        <ObjectKeyCopyButton objectKey={objectKey} scopeToken={owner} />
        {!deleted ? <IrisButton variant="outline" disabled={Boolean(transfer.pending)} onClick={download}>下载当前文件</IrisButton> : null}
        <IrisButton variant="outline" onClick={() => runGuardedNavigation(onBack)}>返回文件</IrisButton>
      </>} />
    <FileDownloadNotice transfer={transfer} />
  </div>
}
