import * as React from 'react'
import { IrisAlert, IrisButton, IrisCard, IrisPasswordInput } from '@iris-ui-kit/react'
import { inspectShare, readSharedFile, validateShareToken, type ShareAction, type ShareInspection } from '../../api/publicShare'
import { downloadBlob, filenameFromDisposition } from '../../download'
import { formatFileSize } from '../files/filePresentation'
import { readSharePreview, sharePreviewKind, type SharePreview } from './sharePreview'

type Pending = { controller: AbortController; cancelled: boolean }

export function ShareRecipientPage({ token }: { token: string }): React.ReactElement {
  const [password, setPassword] = React.useState('')
  const [action, setAction] = React.useState<ShareAction>('preview')
  const [inspection, setInspection] = React.useState<ShareInspection>()
  const [preview, setPreview] = React.useState<SharePreview>()
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const [message, setMessage] = React.useState('')
  const request = React.useRef<Pending>()
  const valid = validateShareToken(token)

  React.useLayoutEffect(() => {
    setPassword(''); setAction('preview'); setInspection(undefined); setPreview(undefined)
    setBusy(''); setError(''); setMessage('')
    return () => {
      request.current?.controller.abort()
      request.current = undefined
    }
  }, [token])

  const resetResult = () => {
    setInspection(undefined); setPreview(undefined); setError(''); setMessage('')
  }
  const run = async (label: string, task: (signal: AbortSignal, current: () => boolean) => Promise<void>) => {
    if (!valid || request.current) return
    const pending = { controller: new AbortController(), cancelled: false }
    request.current = pending
    const current = () => request.current === pending && !pending.controller.signal.aborted
    setBusy(label); setError(''); setMessage('')
    try {
      await task(pending.controller.signal, current)
    } catch (reason) {
      if (current()) setError(reason instanceof Error ? reason.message : '操作失败，请稍后手动重试。')
    } finally {
      if (request.current === pending) {
        request.current = undefined
        setBusy('')
        if (pending.cancelled) setMessage('已取消本次准备。若已开始读取，分享次数可能已使用；取消不能撤回已交给浏览器的文件。')
      }
    }
  }
  const check = () => {
    if (request.current) return
    resetResult()
    void run('正在检查链接', async (signal, current) => {
      const result = await inspectShare(token, password, action, signal)
      if (current()) setInspection(result)
    })
  }
  const read = () => {
    if (!inspection || request.current) return
    setPreview(undefined)
    void run(action === 'preview' ? '正在准备预览' : '正在准备下载', async (signal, current) => {
      const response = await readSharedFile(token, password, action, signal)
      if (!current()) { await response.body?.cancel(); return }
      if (action === 'preview') {
        const result = await readSharePreview(response, signal)
        if (current()) setPreview(result)
      } else {
        const blob = await response.blob()
        if (!current()) return
        await downloadBlob(blob, filenameFromDisposition(response, inspection.filename))
        if (current()) setMessage('文件已交给浏览器处理，请在浏览器下载列表中确认保存结果。')
      }
    })
  }
  const cancel = () => {
    if (!request.current) return
    request.current.cancelled = true
    request.current.controller.abort()
    setBusy('正在取消')
  }

  return <main className="share-recipient">
    <div className="share-recipient-card">
      <p className="login-brand">Aero Vault · 文件分享</p>
      <h1>接收分享文件</h1>
      <p className="muted">无需登录账号。选择访问方式，检查链接后再打开文件。</p>
      {!valid ? <IrisAlert tone="danger" title="分享链接无效">请向分享者索取完整的接收页链接。</IrisAlert> : <>
        <IrisCard variant="outline">
          <form className="share-recipient-form" onSubmit={(event) => { event.preventDefault(); check() }}>
            <label className="access-field"><span>访问方式</span>
              <select aria-label="访问方式" value={action} disabled={Boolean(busy)} onChange={(event) => {
                setAction(event.target.value as ShareAction); resetResult()
              }}><option value="preview">在线预览</option><option value="download">下载文件</option></select>
            </label>
            <label className="access-field"><span>访问密码（如有）</span>
              <IrisPasswordInput aria-label="访问密码" autoComplete="off" value={password} disabled={Boolean(busy)} onChange={(event) => {
                setPassword(event.target.value); resetResult()
              }} />
            </label>
            <IrisButton type="submit" disabled={Boolean(busy)}>检查链接</IrisButton>
            <p className="muted">检查链接不会使用分享次数。密码只用于本次访问。</p>
          </form>
        </IrisCard>
        {inspection ? <ShareReady inspection={inspection} action={action} busy={Boolean(busy)} read={read} /> : null}
        <div role="status" aria-live="polite">
          {busy ? <p>{busy}…</p> : null}
          {error ? <IrisAlert tone="danger" title="暂时无法访问">{error}</IrisAlert> : null}
          {message ? <IrisAlert tone="info">{message}</IrisAlert> : null}
        </div>
        {busy ? <IrisButton variant="outline" disabled={busy === '正在取消'} onClick={cancel}>取消准备</IrisButton> : null}
        {preview ? <SharePreviewView preview={preview} close={() => setPreview(undefined)} /> : null}
      </>}
      <p className="share-recipient-footnote">链接可能被撤销、到期或达到使用次数。无法访问时，请联系分享者。</p>
    </div>
  </main>
}

function ShareReady({ inspection, action, busy, read }: {
  inspection: ShareInspection; action: ShareAction; busy: boolean; read(): void
}): React.ReactElement {
  const kind = sharePreviewKind(inspection.contentType)
  const tooLarge = kind === 'image' && inspection.size !== undefined && inspection.size > 8 * 1024 * 1024
  const unsupported = action === 'preview' && (!kind || tooLarge)
  return <IrisCard variant="outline" header="链接检查通过">
    <dl className="share-file-info">
      <div><dt>文件</dt><dd>{inspection.filename}</dd></div>
      <div><dt>大小</dt><dd>{inspection.size === undefined ? '未知' : formatFileSize(inspection.size)}</dd></div>
      <div><dt>类型</dt><dd>{inspection.contentType || '未知'}</dd></div>
    </dl>
    {unsupported ? <p>{tooLarge ? '图片超过 8 MiB 预览上限。' : '此类型暂不支持在线预览。'}如需下载，请切换访问方式并重新检查权限。</p> : <>
      <p className="muted">点击后会读取文件并可能使用一次分享次数。每次预览或下载分别计次；读取失败或取消也可能已使用。</p>
      {action === 'preview' ? <p className="muted">文本按纯文本显示，最多展示前 64 KiB；图片最大 8 MiB。</p> : null}
      <IrisButton disabled={busy} onClick={read}>{action === 'preview' ? '打开预览' : '下载文件'}</IrisButton>
    </>}
  </IrisCard>
}

function SharePreviewView({ preview, close }: { preview: SharePreview; close(): void }): React.ReactElement {
  const [url, setURL] = React.useState('')
  React.useEffect(() => {
    if (preview.kind !== 'image') return
    const next = URL.createObjectURL(preview.body)
    setURL(next)
    return () => { URL.revokeObjectURL(next); setURL('') }
  }, [preview])
  return <IrisCard variant="outline" header="文件预览">
    <IrisButton size="sm" variant="outline" onClick={close}>关闭预览</IrisButton>
    {preview.truncated ? <p className="muted">内容已截断，仅展示前 64 KiB。</p> : null}
    {preview.kind === 'text' ? <pre className="share-preview-text">{preview.text || '（空文件）'}</pre>
      : url ? <img className="share-preview-image" src={url} alt="分享文件预览" /> : null}
  </IrisCard>
}
