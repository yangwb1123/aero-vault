import * as React from 'react'
import type { VaultClient, VaultObject } from '../../api/vault'
import { useObjectDownload } from '../../hooks/useObjectDownload'
import type { FileLocation } from './fileLocation'

interface FindActionOwner {
  client: VaultClient
  scopeKey: string
  active: boolean
}

interface ShareTarget {
  owner: FindActionOwner
  object: VaultObject
}

export function useFindActions(client: VaultClient, location: FileLocation, query: string) {
  const [revision, setRevision] = React.useState(0)
  const scopeKey = JSON.stringify([location.path, location.view, location.deleted, location.find, query, revision])
  const transfer = useObjectDownload(client, scopeKey)
  const [target, setTarget] = React.useState<ShareTarget>()
  const owner = React.useMemo<FindActionOwner>(() => ({ client, scopeKey, active: true }), [client, scopeKey])
  const scope = React.useRef(owner)
  React.useLayoutEffect(() => {
    owner.active = true
    scope.current = owner
    return () => { owner.active = false }
  }, [owner])
  const canAct = (object: VaultObject) => owner.active && scope.current === owner &&
    query === location.find && !location.deleted && object.bucket === 'default'
  const reset = () => {
    if (!owner.active || scope.current !== owner) return
    owner.active = false
    transfer.cancel()
    setTarget(undefined)
    setRevision((previous) => previous + 1)
  }
  return {
    transfer, reset,
    shareTarget: target?.owner === owner && owner.active && !location.deleted ? target.object : undefined,
    closeShare: () => setTarget(undefined),
    download: (object: VaultObject) => { if (canAct(object)) void transfer.download({ key: object.key }) },
    share: (object: VaultObject) => { if (canAct(object)) setTarget({ owner, object }) },
  }
}
