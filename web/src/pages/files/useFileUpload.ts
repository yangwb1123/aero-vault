import * as React from 'react'
import type { IrisFileUploadFile } from '@iris-ui-kit/react'
import type { VaultClient } from '../../api/vault'
import { createUploadIdempotencyKeyFactory, uploadKey } from './uploadKey'
import { runUploadQueue, uploadResultMessage } from './uploadQueue'
import { finishUploadTasks, reconcileUploadTasks, removeLocalUploadTask, selectedUploadTasks, type UploadTask } from './uploadTasks'
import { blockedUploadTaskIDs, findUploadTargetConflicts } from './uploadConflicts'
import { FOLDER_UPLOAD_LIMIT_MESSAGE, MAX_UPLOAD_FILES, selectFolderFiles } from './folderUploadSelection'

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
  selectionScope: object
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
  const selectionScope = React.useMemo(() => ({}), [client, initialPrefix])
  const scope = React.useRef<UploadScope>({ client, initialPrefix, selectionScope, id: 0, active: true })
  const keyFor = React.useMemo(() => createUploadIdempotencyKeyFactory(), [client])
  const sequence = React.useRef(0)
  React.useLayoutEffect(() => {
    if (scope.current.selectionScope !== selectionScope) {
      scope.current = { client, initialPrefix, selectionScope, id: scope.current.id + 1, active: true }
      setState(initialState(client, initialPrefix))
    }
    scope.current.active = true
    return () => {
      scope.current.id += 1
      scope.current.active = false
      scope.current.controller?.abort()
      scope.current.controller = undefined
    }
  }, [client, initialPrefix, selectionScope])
  const current = state.client === client && state.initialPrefix === initialPrefix ? state : initialState(client, initialPrefix)
  const matches = () => scope.current.active && scope.current.selectionScope === selectionScope
  const canEdit = () => matches() && !scope.current.controller
  const selection = uploadSelectionActions(canEdit, setState, keyFor, () => ++sequence.current)
  const cancel = () => {
    if (!matches() || !scope.current.controller || scope.current.controller.signal.aborted) return
    setState((previous) => matches() ? { ...previous, stopping: true } : previous)
    scope.current.controller.abort()
  }
  const upload = createUploadAction(current, scope, setState, keyFor, onUploaded)
  const conflicts = findUploadTargetConflicts(current.tasks)
  const blockedTaskIDs = blockedUploadTaskIDs(conflicts)
  const bulkBlocked = selectedUploadTasks(current.tasks, current.files, current.prefix, keyFor)
    .some((task) => blockedTaskIDs.has(task.id))
  return { ...current, ...selection, selectionScope, conflicts, blockedTaskIDs, bulkBlocked, cancel,
    upload: () => upload(), retryTask: (id: number) => upload(id) }
}

type SelectionChange = Partial<Pick<UploadState, 'prefix' | 'files' | 'message'>>

function uploadSelectionActions(canEdit: () => boolean, setState: SetState,
  keyFor: (file: File, key: string) => string, nextID: () => number) {
  const edit = (update: (previous: UploadState) => UploadState) => {
    if (canEdit()) setState((previous) => canEdit() ? update(previous) : previous)
  }
  const apply = (previous: UploadState, values: SelectionChange): UploadState => {
    const next = { ...previous, ...values }
    if (values.files === undefined && values.prefix === undefined) return next
    return { ...next, ...reconcileUploadTasks(previous.tasks, next.files, next.prefix, keyFor, nextID) }
  }
  return {
    change: (values: SelectionChange) => edit((previous) => apply(previous, values)),
    addFolder: (incoming: ArrayLike<File>) => {
      if (!canEdit()) return
      // The picker resets its input after this callback. Keep a bounded snapshot for the state update.
      const files = incoming.length > MAX_UPLOAD_FILES ? undefined : Array.from(incoming)
      edit((previous) => {
        const selection = files ? selectFolderFiles(previous.files, files) : { error: FOLDER_UPLOAD_LIMIT_MESSAGE }
        return 'error' in selection
          ? apply(previous, { message: { tone: 'danger', text: selection.error } })
          : apply(previous, { files: selection.files, message: undefined })
      })
    },
    removeTask: (id: number) => edit((previous) => ({
      ...previous, ...removeLocalUploadTask(previous.tasks, previous.files, previous.prefix, keyFor, id),
    })),
  }
}

function createUploadAction(state: UploadState, scope: React.MutableRefObject<UploadScope>, setState: SetState,
  keyFor: (file: File, key: string) => string, onUploaded: () => void) {
  return async (taskID?: number) => {
    const tasks = taskID === undefined ? selectedUploadTasks(state.tasks, state.files, state.prefix, keyFor)
      : state.tasks.filter((task) => task.id === taskID && task.entry && task.state !== 'confirmed')
    if (!tasks.length || scope.current.controller || !scope.current.active ||
      scope.current.client !== state.client || scope.current.initialPrefix !== state.initialPrefix) return
    const blocked = blockedUploadTaskIDs(findUploadTargetConflicts(state.tasks))
    if (tasks.some((task) => blocked.has(task.id))) return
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
