import * as React from 'react'
import type { VaultClient } from '../../api/vault'
import { RecordEditor, type RecordEditState } from './RecordEditor'

export function MetadataPanel({ client, objectKey, onEditStateChange }: {
  client: VaultClient
  objectKey: string
  onEditStateChange?(state: RecordEditState): void
}): React.ReactElement {
  const callback = React.useRef(onEditStateChange)
  callback.current = onEditStateChange
  const scope = React.useMemo(() => ({ active: true,
    tags: { dirty: false, pending: false }, metadata: { dirty: false, pending: false } }), [client, objectKey])
  React.useLayoutEffect(() => {
    scope.active = true
    return () => { scope.active = false; callback.current?.({ dirty: false, pending: false }) }
  }, [scope])
  const report = React.useCallback((kind: 'tags' | 'metadata', state: RecordEditState) => {
    if (!scope.active) return
    scope[kind] = state
    callback.current?.({ dirty: scope.tags.dirty || scope.metadata.dirty,
      pending: scope.tags.pending || scope.metadata.pending })
  }, [scope])
  const tagsState = React.useCallback((state: RecordEditState) => report('tags', state), [report])
  const metadataState = React.useCallback((state: RecordEditState) => report('metadata', state), [report])
  return (
    <div className="object-grid">
      <RecordEditor client={client} objectKey={objectKey} kind="tags" onEditStateChange={tagsState} />
      <RecordEditor client={client} objectKey={objectKey} kind="metadata" onEditStateChange={metadataState} />
    </div>
  )
}
