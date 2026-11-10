import type { IrisFileUploadFile } from '@iris-ui-kit/react'
import { uploadKey } from './uploadKey'
import type { UploadTaskState } from './uploadQueue'

export interface UploadTask {
  id: number
  intentKey: string
  key: string
  name: string
  size: number
  state: UploadTaskState
  entry?: IrisFileUploadFile
  error?: string
}

type IntentKey = (file: File, key: string) => string

/** Duplicate File+Key selections describe one intent; different Files remain distinct. */
export function reconcileUploadTasks(tasks: UploadTask[], files: IrisFileUploadFile[], prefix: string, keyFor: IntentKey, nextID: () => number) {
  const selected: IrisFileUploadFile[] = []
  const active: UploadTask[] = []
  const seen = new Set<string>()
  for (const entry of files) {
    const key = uploadKey(prefix, entry.name)
    const intentKey = keyFor(entry.file, key)
    if (seen.has(intentKey)) continue
    seen.add(intentKey)
    const existing = tasks.find((task) => task.intentKey === intentKey)
    if (existing?.state === 'confirmed') continue
    selected.push(entry)
    active.push(existing ?? { id: nextID(), intentKey, key, name: entry.name, size: entry.file.size, state: 'pending', entry })
  }
  const activeIDs = new Set(active.map((task) => task.id))
  return { files: selected, tasks: [...active, ...tasks.filter((task) => !activeIDs.has(task.id) && task.state !== 'pending')] }
}

export function selectedUploadTasks(tasks: UploadTask[], files: IrisFileUploadFile[], prefix: string, keyFor: IntentKey): UploadTask[] {
  const intents = new Set(files.map((entry) => keyFor(entry.file, uploadKey(prefix, entry.name))))
  return tasks.filter((task) => intents.has(task.intentKey) && task.state !== 'confirmed' && task.entry)
}

export function finishUploadTasks(tasks: UploadTask[], files: IrisFileUploadFile[], prefix: string, keyFor: IntentKey) {
  const confirmed = new Set(tasks.filter((task) => task.state === 'confirmed').map((task) => task.intentKey))
  return {
    files: files.filter((entry) => !confirmed.has(keyFor(entry.file, uploadKey(prefix, entry.name)))),
    tasks: tasks.map((task) => task.state === 'confirmed' ? { ...task, entry: undefined } : task),
  }
}

export function removeLocalUploadTask(tasks: UploadTask[], files: IrisFileUploadFile[], prefix: string, keyFor: IntentKey, id: number) {
  const task = tasks.find((item) => item.id === id)
  if (!task || task.state === 'confirmed' || task.state === 'uploading') return { tasks, files }
  return {
    tasks: tasks.filter((item) => item.id !== id),
    files: files.filter((entry) => keyFor(entry.file, uploadKey(prefix, entry.name)) !== task.intentKey),
  }
}
