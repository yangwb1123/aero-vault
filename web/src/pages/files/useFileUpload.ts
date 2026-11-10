import * as React from 'react'
import type { IrisFileUploadFile } from '@iris-ui-kit/react'
import type { VaultClient } from '../../api/vault'
import { createUploadIdempotencyKeyFactory, uploadKey } from './uploadKey'
import { runUploadQueue, uploadResultMessage } from './uploadQueue'
import { finishUploadTasks, reconcileUploadTasks, removeLocalUploadTask, selectedUploadTasks, type UploadTask } from './uploadTasks'

interface UploadState {
  client: VaultClient
  initialPrefix: string
  prefix: string
  files: IrisFileUploadFile[]
  tasks: UploadTask[]
  busy: boolean
  stopping: boolean
  completed: number
  total: number
  attemptBytes: number
  attemptTarget: string
  message?: ReturnType<typeof uploadResultMessage>
}
interface UploadScope {
  client: VaultClient
  initialPrefix: string
  id: number
  active: boolean
  controller?: AbortController
}
type SetState = React.Dispatch<React.SetStateAction<UploadState>>

function initialState(client: VaultClient, initialPrefix: string): UploadState {
  return { client, initialPrefix, prefix: initialPrefix, files: [], tasks: [], busy: false, stopping: false, completed: 0, total: 0, attemptBytes: 0, attemptTarget: '' }
}

export function useFileUpload(client: VaultClient, initialPrefix: string, onUploaded: () => void) {
  const [state, setState] = React.useState(() => initialState(client, initialPrefix))
  const scope = React.useRef<UploadScope>({ client, initialPrefix, id: 0, active: true })
  const keyFor = React.useMemo(() => createUploadIdempotencyKeyFactory(), [client])
  const sequence = React.useRef(0)
  React.useLayoutEffect(() => {
    if (scope.current.client !== client || scope.current.initialPrefix !== initialPrefix) {
      scope.current = { client, initialPrefix, id: scope.current.id + 1, active: true }
      setState(initialState(client, initialPrefix))
    }
    scope.current.active = true
    return () => {
      scope.current.id += 1
      scope.current.active = false
      scope.current.controller?.abort()
      scope.current.controller = undefined
    }
  }, [client, initialPrefix])
  const current = state.client === client && state.initialPrefix === initialPrefix ? state : initialState(client, initialPrefix)
  const matches = () => scope.current.active && scope.current.client === client && scope.current.initialPrefix === initialPrefix
  const change = (values: Partial<Pick<UploadState, 'prefix' | 'files' | 'message'>>) => {
    if (matches() && !scope.current.controller) setState((previous) => {
      if (!matches()) return previous
      const next = { ...previous, ...values }
      return values.files !== undefined || values.prefix !== undefined
        ? { ...next, ...reconcileUploadTasks(previous.tasks, next.files, next.prefix, keyFor, () => ++sequence.current) } : next
    })
  }
  const cancel = () => {
    if (!matches() || !scope.current.controller || scope.current.controller.signal.aborted) return
    setState((previous) => matches() ? { ...previous, stopping: true } : previous)
    scope.current.controller.abort()
  }
  const upload = createUploadAction(current, scope, setState, keyFor, onUploaded)
  const removeTask = (id: number) => {
    if (matches() && !scope.current.controller) setState((previous) => matches() && !scope.current.controller
      ? { ...previous, ...removeLocalUploadTask(previous.tasks, previous.files, previous.prefix, keyFor, id) } : previous)
  }
  return { ...current, change, cancel, removeTask, upload: () => upload(), retryTask: (id: number) => upload(id) }
}

function createUploadAction(state: UploadState, scope: React.MutableRefObject<UploadScope>, setState: SetState,
  keyFor: (file: File, key: string) => string, onUploaded: () => void) {
  return async (taskID?: number) => {
    const tasks = taskID === undefined ? selectedUploadTasks(state.tasks, state.files, state.prefix, keyFor)
      : state.tasks.filter((task) => task.id === taskID && task.entry && task.state !== 'confirmed')
    if (!tasks.length || scope.current.controller || !scope.current.active ||
      scope.current.client !== state.client || scope.current.initialPrefix !== state.initialPrefix) return
    const id = ++scope.current.id
    const controller = new AbortController()
    scope.current.controller = controller
    const isCurrent = () => scope.current.active && scope.current.id === id && scope.current.client === state.client &&
      scope.current.initialPrefix === state.initialPrefix
    const patch = (values: Partial<UploadState>) => setState((previous) => isCurrent() ? { ...previous, ...values } : previous)
    patch({ busy: true, stopping: false, message: undefined, completed: 0, total: tasks.length,
      attemptBytes: tasks.reduce((total, task) => total + task.size, 0),
      attemptTarget: tasks.length === 1 ? tasks[0].key : uploadKey(state.prefix, '') })
    try {
      const result = await runUploadQueue({ client: state.client, files: tasks.map((task) => ({ ...task.entry!, targetKey: task.key })), prefix: state.prefix, signal: controller.signal,
        keyFor, isCurrent, progress: (completed) => patch({ completed }),
        taskState: (index, status, error) => {
          if (isCurrent()) setState((previous) => isCurrent() ? { ...previous, tasks: previous.tasks.map((task) => task.id === tasks[index].id
            ? { ...task, state: status, error: error instanceof Error ? error.message : error === undefined ? undefined : '上传请求失败' } : task) } : previous)
        } })
      if (!isCurrent()) return
      const message = uploadResultMessage(result)
      setState((previous) => isCurrent() ? { ...previous, ...finishUploadTasks(previous.tasks, previous.files, previous.prefix, keyFor), message } : previous)
      if (result.completed > 0 || result.cancelled) {
        try { onUploaded() } catch {
          patch({ message: { tone: 'danger', text: `${message.text} 文件列表刷新失败，请手动核对。` } })
        }
      }
    } finally {
      if (isCurrent()) {
        scope.current.controller = undefined
        patch({ busy: false, stopping: false })
      }
    }
  }
}
