import * as React from 'react'
import { IrisButton } from '@iris-ui-kit/react'
import type { VaultClient } from '../../api/vault'
import { PreviewPanel } from '../object/PreviewPanel'

export function FileQuickPreview({ client, objectKey, close }: {
  client: VaultClient
  objectKey: string
  close(): void
}): React.ReactElement {
  const titleID = React.useId()
  const title = React.useRef<HTMLHeadingElement>(null)
  React.useLayoutEffect(() => { title.current?.focus() }, [client, objectKey])
  return <section className="file-quick-preview" aria-labelledby={titleID}>
    <header className="file-quick-preview-heading">
      <h2 id={titleID} ref={title} tabIndex={-1}>快速预览</h2>
      <IrisButton type="button" size="sm" variant="outline" onClick={close}>关闭快速预览</IrisButton>
    </header>
    <p className="file-quick-preview-key"><span>完整 Key</span><code>{objectKey}</code></p>
    <p className="file-quick-preview-note">预览当前文件；文本可能仅显示片段，完整内容请使用列表下载。</p>
    <PreviewPanel client={client} objectKey={objectKey} />
  </section>
}
