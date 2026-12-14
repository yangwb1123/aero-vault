import { IrisAlert } from '@iris-ui-kit/react'
import { formatFileSize } from './filePresentation'
import type { UploadTargetConflict } from './uploadConflicts'

export function UploadConflictNotice({ conflicts }: { conflicts: readonly UploadTargetConflict[] }): React.ReactElement | null {
  if (!conflicts.length) return null
  return <section className="upload-conflicts" aria-label="上传目标冲突">
    <IrisAlert tone="warning" title="存在重复的上传目标">
      <p>以下 Key 对应多个尚未确认的本地任务，发送前需先解决冲突。请移除不需要的任务；如需保留两个同名文件，请分次选择并使用不同前缀。</p>
      <ul className="upload-conflict-list">{conflicts.map((conflict) => <li key={conflict.key}>
        <code className="upload-conflict-key">{conflict.key}</code>
        <ul>{conflict.tasks.map((task) => <li key={task.id}>
          <span>任务 #{task.id}</span><strong>{task.name}</strong><span>{formatFileSize(task.size)}</span>
        </li>)}</ul>
      </li>)}</ul>
      <p className="upload-hint">一起修改两个同名文件的前缀仍会冲突。这里只检查本页任务，不检查服务器已有文件；移除本地记录不撤销已发送的请求。</p>
    </IrisAlert>
  </section>
}
