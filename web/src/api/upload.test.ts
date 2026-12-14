import { describe, expect, it, vi } from 'vitest'
import { VaultClient } from './vault'

describe('VaultClient upload', () => {
  it('sends the object content, idempotency key and content type', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 201 }))
    const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)
    const file = new File(['content'], 'retry.txt', { type: 'text/plain' })
    const controller = new AbortController()
    await client.upload('docs/retry.txt', file, 'upload-attempt-1', controller.signal)

    expect(fetcher.mock.calls[0][0]).toBe('/v1/file-content/docs/retry.txt')
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: 'PUT', body: file })
    const headers = new Headers(fetcher.mock.calls[0][1]?.headers)
    expect(headers.get('Idempotency-Key')).toBe('upload-attempt-1')
    expect(headers.get('Content-Type')).toBe('text/plain')
    expect(fetcher.mock.calls[0][1]?.signal).toBe(controller.signal)
  })
})

describe('literal object mutations', () => {
  it.each(['PUT', 'DELETE'] as const)('surfaces a missing content endpoint on %s without a second request', async (method) => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('404 page not found', { status: 404 }))
    const client = new VaultClient('/v1', () => '', fetcher)
    const key = 'docs/metadata'
    const mutation = method === 'PUT' ? client.upload(key, new File(['content'], 'metadata')) : client.deleteFile(key)

    await expect(mutation).rejects.toMatchObject({ status: 404 })
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([['/v1/file-content/docs/metadata', method]])
  })
})
