import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VaultClient, VaultSession, VaultUsage } from '../api/vault'
import { fileLocationRoute } from './files/fileLocation'
import { OverviewPage } from './OverviewPage'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const session: VaultSession = {
  authenticated: true, tenant_id: 'team', subject_id: 'reader', principal_kind: 'user',
  roles: [], groups: [], scopes: ['read'],
}
const usage: VaultUsage = {
  tenant: 'team', used_bytes: 1024, max_bytes: 2048, used_objects: 2, max_objects: 8,
  updated_at: '2026-11-05T00:00:00Z',
}
let mounted: { root: Root; container: HTMLDivElement } | undefined

function clientFor(values: Partial<VaultUsage> = {}): VaultClient {
  return {
    getSession: vi.fn(async () => session),
    getUsage: vi.fn(async () => ({ ...usage, ...values })),
    listBuckets: vi.fn(async () => ['default', 'images']),
  } as unknown as VaultClient
}

async function render(client: VaultClient): Promise<HTMLDivElement> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { root, container }
  await act(async () => { root.render(<OverviewPage client={client} />); await Promise.resolve() })
  return container
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
})

describe('overview daily work entry points', () => {
  it('links to the real file, prefix-find and recycle scopes without extra requests', async () => {
    const client = clientFor()
    const container = await render(client)
    const links = [...container.querySelectorAll<HTMLAnchorElement>('nav[aria-label="文件快捷入口"] a')]
    expect(links).toHaveLength(3)
    const routes = links.map((link) => decodeURIComponent(link.hash.slice(2)))
    expect(routes).toEqual([
      fileLocationRoute({ path: '', view: 'all', deleted: false }),
      fileLocationRoute({ path: '', view: 'all', deleted: false, find: '' }),
      fileLocationRoute({ path: '', view: 'all', deleted: true }),
    ])
    expect(links.map((link) => link.textContent)).toEqual([
      expect.stringContaining('打开文件工作台'), expect.stringContaining('按前缀查找'),
      expect.stringContaining('打开回收站'),
    ])
    expect(container.textContent).toContain('第一次使用')
    expect(client.getSession).toHaveBeenCalledTimes(1)
    expect(client.getUsage).toHaveBeenCalledTimes(1)
    expect(client.listBuckets).toHaveBeenCalledTimes(1)
  })

  it('does not describe zero tenant usage as an empty or authorized file listing', async () => {
    const container = await render(clientFor({ used_bytes: 0, used_objects: 0, max_bytes: 0, max_objects: 0 }))
    expect(container.textContent?.match(/未设置上限/g)).toHaveLength(2)
    expect(container.querySelector('progress')).toBeNull()
    expect(container.textContent).not.toMatch(/上限 0 B|暂无文件|没有文件|已获授权|已授权/)
    expect(container.querySelectorAll('nav[aria-label="文件快捷入口"] a')).toHaveLength(3)
  })
})

describe('overview quota usage', () => {
  it('provides named native progress and actual byte and object percentages', async () => {
    const container = await render(clientFor())
    const bytes = container.querySelector<HTMLProgressElement>('progress[aria-label="已用空间使用进度"]')!
    const objects = container.querySelector<HTMLProgressElement>('progress[aria-label="对象数量使用进度"]')!
    expect(bytes.max).toBe(2048)
    expect(bytes.value).toBe(1024)
    expect(bytes.getAttribute('aria-valuetext')).toContain('1.0 KB / 2.0 KB，已使用 50%')
    expect(objects.max).toBe(8)
    expect(objects.value).toBe(2)
    expect(objects.getAttribute('aria-valuetext')).toContain('2 / 8，已使用 25%')
  })

  it('keeps over-quota values and percentages visible while clamping only the native progress', async () => {
    const container = await render(clientFor({ used_bytes: 4096, used_objects: 10 }))
    const progress = [...container.querySelectorAll<HTMLProgressElement>('progress')]
    expect(progress.map((item) => [item.value, item.max])).toEqual([[2048, 2048], [8, 8]])
    expect(progress[0].getAttribute('aria-valuetext')).toContain('4.0 KB / 2.0 KB，已使用 200%')
    expect(progress[1].getAttribute('aria-valuetext')).toContain('10 / 8，已使用 125%')
    expect(container.textContent).toContain('已使用 200% · 已超出上限')
    expect(container.textContent).toContain('已使用 125% · 已超出上限')
  })

  it('shows zero progress for a finite quota without inventing files or permissions', async () => {
    const container = await render(clientFor({ used_bytes: 0, used_objects: 0 }))
    expect([...container.querySelectorAll<HTMLProgressElement>('progress')].map((item) => item.value)).toEqual([0, 0])
    expect(container.textContent?.match(/已使用 0%/g)).toHaveLength(2)
    expect(container.textContent).not.toMatch(/暂无文件|没有文件|已获授权|已授权/)
  })
})
