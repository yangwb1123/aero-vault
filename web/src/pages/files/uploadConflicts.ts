import type { UploadTask } from './uploadTasks'

export interface UploadTargetConflict {
  key: string
  tasks: UploadTask[]
}

/** Compare every retained local intent, including failed or uncertain old targets. */
export function findUploadTargetConflicts(tasks: readonly UploadTask[]): UploadTargetConflict[] {
  const groups = new Map<string, { tasks: UploadTask[]; intents: Set<string> }>()
  for (const task of tasks) {
    if (task.state === 'confirmed' || !task.entry) continue
    let group = groups.get(task.key)
    if (!group) {
      group = { tasks: [], intents: new Set() }
      groups.set(task.key, group)
    }
    group.tasks.push(task)
    group.intents.add(task.intentKey)
  }
  return [...groups].filter(([, group]) => group.intents.size > 1)
    .map(([key, group]) => ({ key, tasks: group.tasks }))
}

/** Keep every conflicting task ID, even duplicate representatives of one intent. */
export function blockedUploadTaskIDs(conflicts: readonly UploadTargetConflict[]): Set<number> {
  return new Set(conflicts.flatMap((conflict) => conflict.tasks.map((task) => task.id)))
}
