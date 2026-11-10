import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { VaultClient } from '../../api/vault'
import { SharePanel } from './SharePanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

it('offers a same-origin recipient link alongside the unchanged raw link and clears both after revoke', async () => {
  const share = { id: 'id-1', allow_preview: true, allow_download: true, use_count: 0 }
  const client = { listShares: vi.fn(async () => [share]), revokeShare: vi.fn(async () => undefined),
    createShare: vi.fn(async () => ({ share, token: 'new-share-token', url: 'https://vault.example/share/new-share-token' })) } as unknown as VaultClient
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const find = (label: string) => [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === label)!
  try {
    await act(async () => root.render(<SharePanel client={client} bucket="default" objectKey="report.txt" />))
    await act(async () => find('创建分享').click())
    const links = [...container.querySelectorAll('a')]
    expect(links[0].href).toBe('https://vault.example/share/new-share-token')
    expect(links[1].href).toBe(`${window.location.origin}/ui/#/share/new-share-token`)
    expect(links[1].rel).toBe('noreferrer')
    expect(find('复制接收页链接')).toBeDefined()
    await act(async () => find('撤销').click())
    expect(container.querySelector('a')).toBeNull()
  } finally {
    act(() => root.unmount())
    container.remove()
    confirm.mockRestore()
  }
})
