import * as React from 'react'
import { IrisButton } from '@iris-ui-kit/react'

type CopyOwner = { active: boolean }
type CopyStatus = 'pending' | 'success' | 'error'

function writeClipboardKey(objectKey: string): Promise<void> {
  const clipboard = navigator.clipboard
  if (!clipboard || typeof clipboard.writeText !== 'function') throw new Error('Clipboard unavailable')
  const written = clipboard.writeText(objectKey)
  if (!written || typeof written.then !== 'function') throw new Error('Clipboard completion unavailable')
  return written
}

function useKeyCopy(objectKey: string, scopeToken: object) {
  const owner = React.useMemo<CopyOwner>(() => ({ active: true }), [objectKey, scopeToken])
  const currentOwner = React.useRef(owner)
  currentOwner.current = owner
  const pending = React.useRef<{ owner: CopyOwner }>()
  const [state, setState] = React.useState<{ owner: CopyOwner; status: CopyStatus }>()
  React.useLayoutEffect(() => {
    owner.active = true
    return () => {
      owner.active = false
      if (pending.current?.owner === owner) pending.current = undefined
    }
  }, [owner])

  const status = state?.owner === owner ? state.status : undefined
  const copy = async () => {
    if (!owner.active || currentOwner.current !== owner || pending.current) return
    const attempt = { owner }
    pending.current = attempt
    const current = () => owner.active && currentOwner.current === owner && pending.current === attempt
    setState({ owner, status: 'pending' })
    try {
      await writeClipboardKey(objectKey)
      if (current()) setState({ owner, status: 'success' })
    } catch {
      if (current()) setState({ owner, status: 'error' })
    } finally {
      if (pending.current === attempt) pending.current = undefined
    }
  }
  return { status, copy }
}

export function ObjectKeyCopyButton({ objectKey, scopeToken }: {
  objectKey: string
  scopeToken: object
}): React.ReactElement {
  const { status, copy } = useKeyCopy(objectKey, scopeToken)
  return <div className="object-key-copy">
    <IrisButton variant="outline" aria-label="复制完整 Key" disabled={status === 'pending'}
      onClick={() => void copy()}>复制 Key</IrisButton>
    <div className="object-key-copy-feedback" role="status" aria-live="polite">
      {status === 'pending' ? <p>正在复制完整 Key…</p> : null}
      {status === 'success' ? <p>完整 Key 已复制。</p> : null}
      {status === 'error' ? <>
        <p>复制失败，请手动选取下方完整 Key。</p>
        <pre role="textbox" aria-readonly="true" tabIndex={0} aria-label="待手动复制的完整 Key">{objectKey}</pre>
      </> : null}
    </div>
  </div>
}
