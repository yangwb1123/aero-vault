import {
  IrisAlert,
  IrisButton,
  IrisCard,
  IrisFileUpload,
  IrisInput,
} from '@iris-ui-kit/react'
import type { VaultClient } from '../../api/vault'
import { useFileUpload } from './useFileUpload'
import { uploadKey } from './uploadKey'
import { UploadTaskList } from './UploadTaskList'
import { UploadConflictNotice } from './UploadConflictNotice'
import { FolderUploadPicker } from './FolderUploadPicker'
import { MAX_UPLOAD_FILES } from './folderUploadSelection'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KiB', 'MiB', 'GiB', 'TiB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)) - 1, units.length - 1)
  return `${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(bytes / 1024 ** (index + 1))} ${units[index]}`
}

export function UploadPanel({ client, initialPrefix, onUploaded }: {
  client: VaultClient
  initialPrefix: string
  onUploaded(): void
}): React.ReactElement {
  const upload = useFileUpload(client, initialPrefix, onUploaded)
  const targetPrefix = upload.busy ? upload.attemptTarget : uploadKey(upload.prefix, '')
  const totalBytes = upload.busy ? upload.attemptBytes : upload.files.reduce((total, entry) => total + entry.file.size, 0)
  return (
    <IrisCard variant="outline" header="拖拽或选择文件上传">
      <div className="upload-panel">
        <dl className="upload-summary" aria-label="上传概要">
          <div><dt>实际上传位置</dt><dd><code>{targetPrefix || '根目录'}</code></dd></div>
          <div><dt>{upload.busy ? '本次上传' : '待上传'}</dt><dd>{upload.busy ? upload.total : upload.files.length} 个文件 <span>· {formatBytes(totalBytes)}</span></dd></div>
        </dl>
        <div className="upload-step">
          <h3>1. 确认位置</h3>
          <label className="access-field"><span>目标 Key 前缀（可选）</span><IrisInput value={upload.prefix} placeholder="team/project/" disabled={upload.busy} onChange={(event) => upload.change({ prefix: event.target.value })} /></label>
          <p className="muted upload-hint">留空上传到根目录，文件名会接在前缀后。</p>
        </div>
        <div className="upload-step">
          <h3>2. 选择文件</h3>
          <IrisFileUpload multiple maxFiles={MAX_UPLOAD_FILES} value={upload.files} disabled={upload.busy}
            label={`点击选择或将文件拖到这里（最多 ${MAX_UPLOAD_FILES} 个）`} onValueChange={(files) => upload.change({ files })}
            onReject={() => upload.change({ message: { tone: 'danger', text: '部分文件超过数量限制或不符合上传条件。' } })} />
          <FolderUploadPicker disabled={upload.busy} scopeToken={upload.selectionScope} onSelect={upload.addFolder} />
        </div>
        <div className="upload-step">
          <h3>3. 上传并查看结果</h3>
          <UploadConflictNotice conflicts={upload.conflicts} />
          <div className="upload-feedback" role="status" aria-live="polite" aria-atomic="true">
            {upload.busy ? <div className="upload-progress">
              <p>{upload.stopping ? '正在停止上传' : '正在上传'}；已确认完成 {upload.completed}/{upload.total} 个文件。</p>
              <progress aria-label="已确认完成的文件数" value={upload.completed} max={upload.total} />
            </div> : null}
            {upload.message ? <IrisAlert tone={upload.message.tone}>{upload.message.text}</IrisAlert> : null}
          </div>
          <div className="access-actions upload-actions">
            <IrisButton disabled={upload.files.length === 0 || upload.busy || upload.bulkBlocked} loading={upload.busy} onClick={() => void upload.upload()}>{upload.files.length ? `上传 ${upload.files.length} 个文件` : '上传文件'}</IrisButton>
            {upload.busy ? <IrisButton variant="outline" disabled={upload.stopping} onClick={upload.cancel}>取消上传</IrisButton> : null}
          </div>
          {upload.tasks.some((task) => task.state === 'unknown') ? <p className="muted upload-hint">有上传结果未确认的任务。使用上传或重试前请先核对文件列表；不会自动重试这些任务。</p> : null}
        </div>
        <UploadTaskList tasks={upload.tasks} busy={upload.busy} blockedTaskIDs={upload.blockedTaskIDs}
          retry={(id) => void upload.retryTask(id)} remove={upload.removeTask} />
      </div>
    </IrisCard>
  )
}
