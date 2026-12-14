import * as React from 'react'
import { IrisBadge, IrisButton } from '@iris-ui-kit/react'
import { formatFileSize } from './filePresentation'
import type { UploadTask } from './uploadTasks'

const stateLabels = {
  pending: '待发送', uploading: '上传中', confirmed: '已确认成功', failed: '请求失败', unknown: '结果未确认',
} as const

interface TaskListProps {
  tasks: UploadTask[]
  busy: boolean
  blockedTaskIDs?: ReadonlySet<number>
  retry(id: number): void
  remove(id: number): void
}

export function UploadTaskList({ tasks, busy, blockedTaskIDs, retry, remove }: TaskListProps): React.ReactElement | null {
  const [showConfirmed, setShowConfirmed] = React.useState(false)
  if (!tasks.length) return null
  const outstanding = tasks.filter((task) => task.state !== 'confirmed')
  const confirmed = tasks.filter((task) => task.state === 'confirmed')
  return <div className="upload-task-list" aria-label="逐文件上传任务">
    {outstanding.length ? <>
      <p className="muted upload-hint">移除本地任务仅清除本页记录，不撤销服务端写入。</p>
      <ul>{outstanding.map((task) => <UploadTaskRow key={task.id} task={task} busy={busy}
        blocked={blockedTaskIDs?.has(task.id)} retry={retry} remove={remove} />)}</ul>
    </> : null}
    {confirmed.length ? <div className="upload-confirmed-history">
      <div className="upload-history-heading"><span role="status">已确认成功 {confirmed.length} 个文件</span>
        <IrisButton size="sm" variant="ghost" aria-expanded={showConfirmed} onClick={() => setShowConfirmed(!showConfirmed)}>{showConfirmed ? '收起已确认记录' : '查看已确认记录'}</IrisButton>
      </div>
      {showConfirmed ? <ul>{confirmed.map((task) => <UploadTaskRow key={task.id} task={task} busy={busy} retry={retry} remove={remove} />)}</ul> : null}
    </div> : null}
  </div>
}

function UploadTaskRow({ task, busy, blocked, retry, remove }: Omit<TaskListProps, 'tasks'> & { task: UploadTask; blocked?: boolean }): React.ReactElement {
  const canRetry = task.entry && task.state !== 'confirmed' && task.state !== 'uploading'
  const labelSuffix = blocked ? ` · 任务 ${task.id}` : ''
  return <li className={`upload-task upload-task-${task.state}`} data-task-id={task.id}>
    <div className="upload-task-heading"><strong>{task.name}</strong><IrisBadge tone={task.state === 'confirmed' ? 'success' : task.state === 'unknown' || task.state === 'failed' ? 'warning' : 'neutral'}>{stateLabels[task.state]}</IrisBadge></div>
    <p className="upload-task-target"><span>目标 Key：</span><code>{task.key}</code></p>
    <div className="upload-task-meta"><span>{formatFileSize(task.size)}{blocked ? ` · 任务 #${task.id}` : ''}</span>
      {canRetry ? <div className="upload-task-actions">
        <IrisButton size="sm" variant="outline" disabled={busy || blocked} aria-label={`${task.state === 'pending' ? '发送' : '重试'} ${task.key}${labelSuffix}`} onClick={() => retry(task.id)}>
          {task.state === 'pending' ? '发送此文件' : task.state === 'unknown' ? '核对后重试' : '重试此文件'}
        </IrisButton>
        <IrisButton size="sm" variant="ghost" disabled={busy} aria-label={`移除本地任务 ${task.key}${labelSuffix}`} onClick={() => remove(task.id)}>移除本地任务</IrisButton>
      </div> : null}
    </div>
    {blocked ? <p className="upload-task-explanation upload-task-conflict">目标冲突：此 Key 还有其他未确认任务。移除冲突后才能发送此文件；移除不等于回滚。</p> : null}
    {task.state === 'unknown' ? <p className="upload-task-explanation">请求可能已在服务端保存。请核对文件列表后再显式重试；取消不等于回滚。</p> : null}
    {task.state === 'failed' ? <p className="upload-task-explanation">服务端返回请求错误，请核对后重试；这不是“确定未保存”的证明。</p> : null}
    {task.error ? <p className="upload-task-error">{task.error}</p> : null}
  </li>
}
