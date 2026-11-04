import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { CreateShareInput, Share } from '../../api/access'
import { VaultClient } from '../../api/vault'
import { SharePanel } from './SharePanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const selectedBucket = 'project-shares'
const literalKey = '  资料/雪 +%2F%20%23%3F?#.txt  '
const shareURL = 'https://vault.example/share/literal-secret'

interface ShareRequest {
  method: string
  url: URL
  body?: CreateShareInput
}

type Reply = (request: ShareRequest) => Response | Promise<Response>
let mounted: { container: HTMLDivElement; root: Root } | undefined

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function makeShare(id = 'literal-share', key = literalKey, bucket = selectedBucket): Share {
  return {
    id, bucket, key, name: id, allow_preview: true, allow_download: true,
    use_count: 0, created_by: 'alice', created_at: '2026-11-04T00:00:00Z',
  }
}

function created(key = literalKey, bucket = selectedBucket): Response {
  return json({ share: makeShare('literal-share', key, bucket), token: 'literal-secret', url: shareURL }, 201)
}

function instrument(reply: Reply): { client: VaultClient; requests: ShareRequest[] } {
  const requests: ShareRequest[] = []
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request: ShareRequest = {
      method: init?.method ?? 'GET',
      url: new URL(String(input), 'https://vault.example'),
      body: init?.body ? JSON.parse(String(init.body)) as CreateShareInput : undefined,
    }
    requests.push(request)
    return reply(request)
  })
  return { client: new VaultClient('/v1', () => 'memory-only-test-token', fetcher), requests }
}

function targets(requests: ShareRequest[]): Array<[string, string | null, string | null]> {
  return requests.map(({ method, url, body }) => {
    expect(url.pathname).toBe('/v1/shares')
    expect(url.hash).toBe('')
    if (method === 'GET') expect(url.searchParams.getAll('key')).toHaveLength(1)
    return [method, body?.bucket ?? url.searchParams.get('bucket'), body?.key ?? url.searchParams.get('key')]
  })
}

async function renderPanel(client: VaultClient, bucket = selectedBucket, objectKey?: string): Promise<void> {
  await act(async () => mounted?.root.render(
    <React.StrictMode><SharePanel client={client} bucket={bucket} objectKey={objectKey} /></React.StrictMode>,
  ))
}

async function mountPanel(client: VaultClient, objectKey?: string): Promise<HTMLDivElement> {
  const container = document.createElement('div')
  document.body.append(container)
  mounted = { container, root: createRoot(container) }
  await renderPanel(client, selectedBucket, objectKey)
  return container
}

function field(container: HTMLElement, label: string): HTMLInputElement {
  const input = [...container.querySelectorAll('label')]
    .find((element) => element.textContent?.includes(label))?.querySelector('input')
  if (!(input instanceof HTMLInputElement)) throw new Error(`input not found: ${label}`)
  return input
}

function buttons(container: HTMLElement, label: string): HTMLButtonElement[] {
  return [...container.querySelectorAll('button')].filter((element) => element.textContent?.trim() === label)
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = buttons(container, label)[0]
  if (!found) throw new Error(`button not found: ${label}`)
  return found
}

async function change(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => element.click())
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((accept) => { resolve = accept })
  return { promise, resolve }
}

function expectNoCapability(container: HTMLElement): void {
  expect(container.querySelector('a')).toBeNull()
  expect(buttons(container, '复制')).toHaveLength(0)
  expect(buttons(container, '撤销')).toHaveLength(0)
  expect(container.textContent).not.toContain('分享链接已创建')
}

afterEach(() => {
  if (mounted) act(() => mounted?.root.unmount())
  mounted?.container.remove()
  mounted = undefined
  vi.restoreAllMocks()
})

it.each([literalKey, 'docs/ordinary.txt'])('uses the exact editable Key in list queries and create JSON: %j', async (key) => {
  let active = false
  const { client, requests } = instrument(({ method }) => {
    if (method === 'POST') { active = true; return created(key) }
    return json({ shares: active ? [makeShare('literal-share', key)] : [] })
  })
  const container = await mountPanel(client)
  expect(requests).toHaveLength(0)
  await change(field(container, '对象 Key'), key)
  expect(field(container, '对象 Key').value).toBe(key)
  expect(field(container, '对象 Key').readOnly).toBe(false)
  await click(button(container, '刷新列表'))
  await click(button(container, '创建分享'))
  expect(targets(requests)).toEqual([
    ['GET', selectedBucket, key], ['POST', selectedBucket, key], ['GET', selectedBucket, key],
  ])
  expect(requests[1].body).toEqual({
    bucket: selectedBucket, key, allow_preview: true, allow_download: true, ttl_seconds: 3600,
  })
  expect(container.querySelector('a')?.href).toBe(shareURL)
  expect(buttons(container, '复制')).toHaveLength(1)
  expect(container.textContent).toContain('literal-share')
})

it.each([literalKey.trimStart(), literalKey.trimEnd()])('fences rows, copy URL and delayed lists for whitespace-distinct Key %j', async (nextKey) => {
  const oldList = deferred<Response>()
  let lists = 0
  const { client, requests } = instrument(({ method }) => {
    if (method === 'POST') return created()
    lists += 1
    return lists === 2 ? oldList.promise : json({ shares: lists === 1 ? [makeShare()] : [] })
  })
  const container = await mountPanel(client)
  await change(field(container, '对象 Key'), literalKey)
  await click(button(container, '创建分享'))
  expect(container.textContent).toContain('literal-share')
  expect(container.querySelector('a')?.href).toBe(shareURL)
  await click(button(container, '刷新列表'))
  await change(field(container, '对象 Key'), nextKey)
  expect(container.textContent).not.toContain('literal-share')
  expectNoCapability(container)
  expect(requests).toHaveLength(3)
  expect(button(container, '刷新列表').disabled).toBe(false)
  await click(button(container, '刷新列表'))
  await act(async () => {
    oldList.resolve(json({ shares: [makeShare('late-old-share')] }))
    await oldList.promise
  })
  expect(container.textContent).toContain('没有有效分享链接')
  expect(container.textContent).not.toContain('late-old-share')
  expectNoCapability(container)
  expect(targets(requests)).toEqual([
    ['POST', selectedBucket, literalKey], ['GET', selectedBucket, literalKey],
    ['GET', selectedBucket, literalKey], ['GET', selectedBucket, nextKey],
  ])
})

const failures = [
  { name: 'denial', message: 'literal AccessDenied', reply: () => json({ error: { code: 'AccessDenied', message: 'literal AccessDenied' } }, 403) },
  { name: 'not-found', message: 'literal NotFound', reply: () => json({ error: { code: 'NotFound', message: 'literal NotFound' } }, 404) },
  { name: 'provider', message: 'literal ProviderUnavailable', reply: () => json({ error: { code: 'ProviderUnavailable', message: 'literal ProviderUnavailable' } }, 503) },
  { name: 'transport', message: 'literal transport failure', reply: () => { throw new TypeError('literal transport failure') } },
]

it.each(failures)('retains a literal-target list $name without fallback or mutation', async (failure) => {
  const { client, requests } = instrument(({ url }) => url.searchParams.get('key') === literalKey
    ? failure.reply() : json({ shares: [makeShare('wrong-trimmed-share')] }))
  const container = await mountPanel(client)
  await change(field(container, '对象 Key'), literalKey)
  await click(button(container, '刷新列表'))
  expect(container.textContent).toContain(failure.message)
  await change(field(container, '链接名称'), 'unrelated setting')
  expect(container.textContent).toContain(failure.message)
  expect(container.textContent).not.toContain('没有有效分享链接')
  expect(container.textContent).not.toContain('wrong-trimmed-share')
  expectNoCapability(container)
  expect(targets(requests)).toEqual([['GET', selectedBucket, literalKey]])
})

it.each(failures)('clears prior success and never retries a rejected/unknown literal-target create: $name', async (failure) => {
  let attempts = 0
  const { client, requests } = instrument(({ method, body }) => {
    if (method === 'GET') return json({ shares: [] })
    attempts += 1
    if (attempts === 1 || body?.key !== literalKey) return created()
    // The transport case models an attempted write whose result was not received.
    return failure.reply()
  })
  const container = await mountPanel(client)
  await change(field(container, '对象 Key'), literalKey)
  await click(button(container, '创建分享'))
  expect(container.querySelector('a')?.href).toBe(shareURL)
  await click(button(container, '创建分享'))
  expect(container.textContent).toContain(failure.message)
  await change(field(container, '链接名称'), 'no automatic replay')
  expect(container.textContent).toContain(failure.message)
  expectNoCapability(container)
  expect(attempts).toBe(2)
  expect(targets(requests)).toEqual([
    ['POST', selectedBucket, literalKey], ['GET', selectedBucket, literalKey], ['POST', selectedBucket, literalKey],
  ])
})

it('suppresses requests for empty and whitespace-only editable input', async () => {
  const { client, requests } = instrument(() => created())
  const container = await mountPanel(client)
  for (const key of ['', ' ', '\t \u3000 ']) {
    await change(field(container, '对象 Key'), key)
    await click(button(container, '刷新列表'))
    await click(button(container, '创建分享'))
    expect(requests).toHaveLength(0)
    expectNoCapability(container)
  }
})

it.each([literalKey, '  \u3000  '])('keeps the bound read-only Key literal, even when whitespace-only: %j', async (key) => {
  const { client, requests } = instrument(({ method }) => method === 'POST' ? created(key) : json({ shares: [] }))
  const container = await mountPanel(client, key)
  expect(field(container, '对象 Key').value).toBe(key)
  expect(field(container, '对象 Key').readOnly).toBe(true)
  await click(button(container, '创建分享'))
  expect(targets(requests)).toEqual([
    ['GET', selectedBucket, key], ['GET', selectedBucket, key],
    ['POST', selectedBucket, key], ['GET', selectedBucket, key],
  ])
  expect(container.querySelector('a')?.href).toBe(shareURL)
})

it('preserves settings and confirmed revocation for an editable literal target', async () => {
  let active = false
  const { client, requests } = instrument(({ method }) => {
    if (method === 'POST') { active = true; return created() }
    if (method === 'DELETE') { active = false; return new Response(null, { status: 204 }) }
    return json({ shares: active ? [makeShare()] : [] })
  })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const container = await mountPanel(client)
  await change(field(container, '对象 Key'), literalKey)
  await change(field(container, '链接名称'), ' Review ')
  await change(field(container, '访问密码'), ' pw ')
  await change(field(container, '有效期'), '900')
  await change(field(container, '最多使用次数'), '2')
  await click(field(container, '允许预览'))
  await click(button(container, '创建分享'))
  expect(requests[0].body).toEqual({
    bucket: selectedBucket, key: literalKey, name: 'Review', password: ' pw ',
    allow_preview: false, allow_download: true, ttl_seconds: 900, max_uses: 2,
  })
  await click(button(container, '撤销'))
  expect(confirm).toHaveBeenCalledWith('撤销这个分享链接？撤销后访问会立即失效。')
  expect(requests).toHaveLength(2)
  expect(container.querySelector('a')?.href).toBe(shareURL)
  confirm.mockReturnValue(true)
  await click(button(container, '撤销'))
  expect(requests[2].method).toBe('DELETE')
  expect(requests[2].url.pathname).toBe('/v1/shares/literal-share')
  expect(targets(requests.filter(({ method }) => method !== 'DELETE'))).toEqual([
    ['POST', selectedBucket, literalKey], ['GET', selectedBucket, literalKey], ['GET', selectedBucket, literalKey],
  ])
  expectNoCapability(container)
  expect(container.textContent).toContain('没有有效分享链接')
})

it.each(['bucket', 'client', 'unmount'] as const)('fences delayed editable creates after %s changes under StrictMode', async (boundary) => {
  const pending = deferred<Response>()
  const { client, requests } = instrument(() => pending.promise)
  const replacement = instrument(() => json({ shares: [] }))
  const container = await mountPanel(client)
  await change(field(container, '对象 Key'), literalKey)
  await click(button(container, '创建分享'))
  await click(button(container, '创建分享'))
  expect(targets(requests)).toEqual([['POST', selectedBucket, literalKey]])
  expectNoCapability(container)
  if (boundary === 'bucket') await renderPanel(client, 'other-bucket')
  if (boundary === 'client') await renderPanel(replacement.client)
  if (boundary === 'unmount') {
    act(() => mounted?.root.unmount())
    mounted = undefined
    container.remove()
  }
  await act(async () => { pending.resolve(created()); await pending.promise })
  expectNoCapability(container)
  expect(targets(requests)).toEqual([['POST', selectedBucket, literalKey]])
  expect(replacement.requests).toHaveLength(0)
})

it('does not refresh the old whitespace-distinct scope after a delayed revoke', async () => {
  const pending = deferred<Response>()
  const { client, requests } = instrument(({ method }) => {
    if (method === 'POST') return created()
    if (method === 'DELETE') return pending.promise
    return json({ shares: [makeShare()] })
  })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const container = await mountPanel(client)
  await change(field(container, '对象 Key'), literalKey)
  await click(button(container, '创建分享'))
  await click(button(container, '撤销'))
  await change(field(container, '对象 Key'), literalKey.trimEnd())
  expectNoCapability(container)
  await act(async () => { pending.resolve(new Response(null, { status: 204 })); await pending.promise })
  expectNoCapability(container)
  expect(container.textContent).not.toContain('literal-share')
  expect(requests.map(({ method }) => method)).toEqual(['POST', 'GET', 'DELETE'])
  expect(button(container, '刷新列表').disabled).toBe(false)
})
