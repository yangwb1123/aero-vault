import { describe, expect, it, vi } from 'vitest'
import { VaultClient } from './vault'

describe('VaultClient object management APIs', () => {
  it('loads deleted files and replaces tags and metadata', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body))
        expect(body).toEqual(path.endsWith('/tags') ? { team: 'platform' } : { owner: 'alice' })
        return jsonResponse({ status: 'ok' })
      }
      if (path.endsWith('/tags')) return jsonResponse({ tags: { team: 'platform' } })
      if (path.endsWith('/metadata')) return jsonResponse({ owner: 'alice' })
      return jsonResponse({ objects: [], has_more: false })
    })
    const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)

    await client.listFiles('docs/', true)
    await expect(client.getTags('docs/a b.txt')).resolves.toEqual({ team: 'platform' })
    await client.putTags('docs/a b.txt', { team: 'platform' })
    await expect(client.getMetadata('docs/a b.txt')).resolves.toEqual({ owner: 'alice' })
    await client.putMetadata('docs/a b.txt', { owner: 'alice' })
    expect(String(fetcher.mock.calls[0][0])).toBe('/v1/files?limit=200&prefix=docs%2F&deleted=true')
    expect(String(fetcher.mock.calls[1][0])).toBe('/v1/files/docs/a%20b.txt/tags')
  })

  it('lists and downloads an exact object version', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/versions')) return jsonResponse({ versions: [{ version_id: 'v/1' }] })
      return new Response('version bytes', { status: 200 })
    })
    const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)

    await expect(client.listVersions('docs/a.txt')).resolves.toEqual([{ version_id: 'v/1' }])
    await expect(client.downloadVersion('docs/a.txt', 'v/1')).resolves.toBeInstanceOf(Blob)
    expect(String(fetcher.mock.calls[1][0])).toBe('/v1/files/docs/a.txt?representation=content&version=v%2F1')
  })

  it('requests only the first 4 KiB for a safe object preview', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>
      expect(headers.Range).toBe('bytes=0-4095')
      expect(headers.Accept).toBe('*/*')
      return new Response('preview', { status: 206, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    })
    const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)

    await expect(client.previewObject('docs/a.txt')).resolves.toMatchObject({
      contentType: 'text/plain', partial: true,
    })
    expect(String(fetcher.mock.calls[0][0])).toBe('/v1/files/docs/a.txt?representation=content')
  })

  it('uses the bounded thumbnail endpoint for JPEG previews', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/thumbnail?')) {
        return new Response('thumbnail', { status: 200, headers: { 'Content-Type': 'image/jpeg' } })
      }
      return new Response('jpeg header', { status: 206, headers: { 'Content-Type': 'image/jpeg' } })
    })
    const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)

    await expect(client.previewObject('images/hero.jpg')).resolves.toMatchObject({
      contentType: 'image/jpeg', partial: false,
    })
    expect(String(fetcher.mock.calls[1][0])).toBe('/v1/files/images/hero.jpg?representation=thumbnail&w=1280&h=960')
  })

  it('manages restore, presign, and legal hold operations', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path.includes('/presign?')) return jsonResponse({ url: 'https://vault/signed', expires: '2026-01-01T00:00:00Z' })
      if (path.includes('/legal-hold?') && init?.method === 'DELETE') return new Response(null, { status: 204 })
      if (path.includes('/legal-hold?')) return jsonResponse({ error: { code: 'NotFound', message: 'missing' } }, 404)
      if (path.endsWith('/restore')) return jsonResponse({ status: 'restored' })
      return jsonResponse({ status: 'ok' })
    })
    const client = new VaultClient('/v1', () => 'token', fetcher as typeof fetch)

    await client.restoreObject('trash/a.txt')
    await expect(client.presignObject('trash/a.txt', 'get', 900)).resolves.toMatchObject({ url: 'https://vault/signed' })
    await expect(client.getLegalHold('trash/a.txt')).resolves.toBeUndefined()
    await client.putLegalHold('trash/a.txt', 'case-42')
    await client.removeLegalHold('trash/a.txt')
    expect(String(fetcher.mock.calls[1][0])).toBe('/v1/files/trash/a.txt/presign?op=get&expires=900')
    expect(JSON.parse(String(fetcher.mock.calls[3][1]?.body))).toEqual({ key: 'trash/a.txt', reason: 'case-42' })
  })
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('strict restore acknowledgments', () => {
  it.each([null, true, 'restored', [], {}, { status: 'ok' }, { status: 'Restored' }, { status: true }])(
    'rejects malformed successful acknowledgment %j without retrying', async (payload) => {
      const fetcher = vi.fn<typeof fetch>(async () => jsonResponse(payload))
      const client = new VaultClient('/v1', () => 'token', fetcher)
      await expect(client.restoreObject('literal/%2F+?#')).rejects.toThrow('恢复响应未确认，请先核对对象当前状态。')
      expect(fetcher).toHaveBeenCalledExactlyOnceWith('/v1/files/literal/%252F%2B%3F%23/restore', expect.objectContaining({ method: 'POST' }))
    },
  )

  it.each(['<html>synthetic-secret</html>', '{"status":"synthetic-secret"', ''])('hides unsuccessful JSON parsing diagnostics (%j)', async (body) => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(body, { status: 200 }))
    const client = new VaultClient('/v1', () => 'token', fetcher)
    await expect(client.restoreObject('one')).rejects.toThrow(/^恢复响应未确认，请先核对对象当前状态。$/)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('preserves concrete HTTP errors before acknowledgment parsing', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => jsonResponse({ error: { code: 'QuotaExceeded', message: 'quota exceeded' } }, 507))
    const client = new VaultClient('/v1', () => 'token', fetcher)
    await expect(client.restoreObject('one')).rejects.toMatchObject({ status: 507, code: 'QuotaExceeded', message: 'quota exceeded' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
