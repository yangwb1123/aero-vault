import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UploadConflictNotice } from './UploadConflictNotice'
import { UploadTaskList } from './UploadTaskList'
import type { UploadTask } from './uploadTasks'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let mounted: { container: HTMLDivElement; root: Root } | undefined
afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
})

function task(id: number, key = ' 中文 +%2F?#/same.txt '): UploadTask {
  const file = new File([`file bytes ${id}`], 'same.txt', { type: 'text/plain' })
  return { id, key, name: file.name, size: file.size, intentKey: `intent-${id}`, state: 'pending',
    entry: { name: file.name, size: file.size, type: file.type, file } }
}

function render(element: React.ReactElement) {
  const container = document.createElement('div')
  document.body.append(container)
  mounted = { container, root: createRoot(container) }
  act(() => mounted?.root.render(element))
  return container
}

describe('local upload conflict presentation', () => {
  it('has no conflict notice when no local conflict is present', () => {
    expect(render(<UploadConflictNotice conflicts={[]} />).children).toHaveLength(0)
  })

  it('preserves exact Keys, displays each task identity and explains the local boundary', () => {
    const key = ' 中文 +%2F?#/<img src=x onerror=alert(1)> '
    const container = render(<UploadConflictNotice conflicts={[{ key, tasks: [task(11, key), task(22, key)] }]} />)
    expect(container.querySelector('code')?.textContent).toBe(key)
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('任务 #11')
    expect(container.textContent).toContain('任务 #22')
    expect(container.textContent).toContain('一起修改两个同名文件的前缀仍会冲突')
    expect(container.textContent).toContain('不检查服务器已有文件')
    expect(container.textContent).toContain('移除本地记录不撤销已发送的请求')
  })

  it('blocks only conflicting send controls and keeps exact local removal available', () => {
    const retry = vi.fn(), remove = vi.fn()
    const container = render(<UploadTaskList tasks={[task(1), task(2), task(3, 'other.txt')]}
      blockedTaskIDs={new Set([1, 2])} busy={false} retry={retry} remove={remove} />)
    const first = container.querySelector<HTMLElement>('[data-task-id="1"]')!
    const second = container.querySelector<HTMLElement>('[data-task-id="2"]')!
    const unique = container.querySelector<HTMLElement>('[data-task-id="3"]')!
    const [firstSend, firstRemove] = first.querySelectorAll<HTMLButtonElement>('button')
    expect(firstSend.disabled).toBe(true)
    expect(firstRemove.disabled).toBe(false)
    expect(firstSend.getAttribute('aria-label')).toContain('任务 1')
    expect(second.querySelector('button')?.getAttribute('aria-label')).toContain('任务 2')
    act(() => firstSend.click())
    expect(retry).not.toHaveBeenCalled()
    act(() => firstRemove.click())
    expect(remove).toHaveBeenCalledExactlyOnceWith(1)
    act(() => unique.querySelector<HTMLButtonElement>('button')!.click())
    expect(retry).toHaveBeenCalledExactlyOnceWith(3)
    expect(unique.textContent).not.toContain('目标冲突')
  })

  it('keeps remove and send disabled for an in-flight upload even when conflicts are visible', () => {
    const retry = vi.fn(), remove = vi.fn()
    const container = render(<UploadTaskList tasks={[task(1), task(2)]} blockedTaskIDs={new Set([1, 2])}
      busy retry={retry} remove={remove} />)
    for (const button of container.querySelectorAll<HTMLButtonElement>('button')) {
      expect(button.disabled).toBe(true)
      act(() => button.click())
    }
    expect(retry).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })
})
