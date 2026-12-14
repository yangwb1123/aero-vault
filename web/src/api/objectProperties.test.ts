import { describe, expect, it, vi } from 'vitest'
import { VaultApiError, VaultClient } from './vault'

function head(headers: HeadersInit = {}, status = 200): Response {
  return new Response(null, { status, headers })
}

function clientFor(response: Response) {
  const fetcher = vi.fn<typeof fetch>(async () => response)
  return { client: new VaultClient('/v1', () => 'fixture-token', fetcher), fetcher }
}

function deferred() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((accept) => { resolve = accept })
  return { promise, resolve }
}

describe('current object properties HEAD transport', () => {
  it('encodes the literal Key once and sends authenticated uncached HEAD without Range or validators', async () => {
    const { client, fetcher } = clientFor(head({ 'Content-Length': '0' }))
    const controller = new AbortController()
    await expect(client.headObject(' 资料/%2F +?#/metadata ', controller.signal)).resolves.toMatchObject({ sizeBytes: 0n })
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      '/v1/files/%20%E8%B5%84%E6%96%99/%252F%20%2B%3F%23/metadata%20?representation=content',
      expect.objectContaining({ method: 'HEAD', cache: 'no-store', signal: controller.signal, credentials: 'same-origin',
        headers: { Accept: '*/*', Authorization: 'Bearer fixture-token' } }),
    )
    const [, init] = fetcher.mock.calls[0]
    expect(init?.body).toBeUndefined()
    expect(Object.keys(init?.headers ?? {}).map((name) => name.toLowerCase())).not.toContain('range')
    expect(Object.keys(init?.headers ?? {}).map((name) => name.toLowerCase())).not.toContain('if-none-match')
  })

  it('reads only successful response headers and preserves complete MIME, ETag, encoding and storage class values', async () => {
    const response = head({ 'Content-Length': '9007199254740993123456789',
      'Content-Type': 'Text/Plain; charset=UTF-8; profile="CaseSensitive"',
      'Last-Modified': 'Fri, 27 Nov 2026 12:34:56 GMT', ETag: 'W/"opaque%2F+?#:ABC"',
      'Content-Encoding': 'gzip, custom', 'X-Storage-Class': 'STANDARD_IA', 'x-amz-storage-class': 'wrong-header' })
    const bodyReads = ['blob', 'arrayBuffer', 'json', 'text'] as const
    for (const method of bodyReads) vi.spyOn(response, method).mockRejectedValue(new Error('body must not be read'))
    const { client, fetcher } = clientFor(response)
    await expect(client.headObject('tags')).resolves.toEqual({ sizeBytes: 9007199254740993123456789n,
      contentType: 'Text/Plain; charset=UTF-8; profile="CaseSensitive"',
      lastModified: 'Fri, 27 Nov 2026 12:34:56 GMT', etag: 'W/"opaque%2F+?#:ABC"',
      contentEncoding: 'gzip, custom', storageClass: 'STANDARD_IA' })
    for (const method of bodyReads) expect(response[method]).not.toHaveBeenCalled()
    expect(response.bodyUsed).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it.each([403, 404, 500])('preserves standard HTTP %s errors instead of inventing properties or falling back to GET', async (status) => {
    const response = new Response(JSON.stringify({ error: { code: 'FixtureError', message: 'request refused', request_id: 'head-17' } }), { status })
    const { client, fetcher } = clientFor(response)
    await expect(client.headObject('literal%2F')).rejects.toMatchObject({ status, code: 'FixtureError', message: 'request refused', requestId: 'head-17' })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][1]?.method).toBe('HEAD')
  })

  it.each([201, 202, 204, 206])('rejects unexpected successful HTTP %s without reading the response body', async (status) => {
    const response = head({ 'Content-Length': '123' }, status)
    const json = vi.spyOn(response, 'json')
    const blob = vi.spyOn(response, 'blob')
    const { client, fetcher } = clientFor(response)
    await expect(client.headObject('one')).rejects.toThrow(/^对象属性响应未确认，请稍后重试读取。$/)
    expect(json).not.toHaveBeenCalled()
    expect(blob).not.toHaveBeenCalled()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('keeps a non-2xx empty HEAD response as a standard typed transport error', async () => {
    const { client, fetcher } = clientFor(head({}, 404))
    await expect(client.headObject('one')).rejects.toBeInstanceOf(VaultApiError)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})

describe('precise and absent object property headers', () => {
  it.each([['0', 0n], ['00042', 42n], ['9007199254740993', 9007199254740993n],
    ['18446744073709551615', 18446744073709551615n]])('parses unsigned decimal Content-Length %s exactly', async (value, expected) => {
    const { client } = clientFor(head({ 'Content-Length': String(value) }))
    expect((await client.headObject('one')).sizeBytes).toBe(expected)
  })

  it.each(['', '-1', '+1', '1.0', '1e3', '0x10', 'Infinity', 'NaN', '1 2', '1, 2', '¹²'])('does not invent a size for malformed Content-Length %j', async (value) => {
    const { client } = clientFor(head({ 'Content-Length': value }))
    expect((await client.headObject('one')).sizeBytes).toBeUndefined()
  })

  it('leaves every missing property undefined and ignores alternate storage class headers', async () => {
    const { client } = clientFor(head({ 'x-amz-storage-class': 'ARCHIVE' }))
    const properties = await client.headObject('one')
    expect(Object.values(properties).every((value) => value === undefined)).toBe(true)
    expect(properties.sizeBytes).toBeUndefined()
    expect(properties.lastModified).toBeUndefined()
    expect(properties.storageClass).toBeUndefined()
  })

  it.each(['Thu, 29 Feb 2024 23:59:59 GMT', 'Fri, 27 Nov 2026 12:34:56 GMT',
    'Sat, 01 Jan 0000 00:00:00 GMT'])('keeps valid IMF-fixdate Last-Modified %s unchanged', async (value) => {
    const { client } = clientFor(head({ 'Last-Modified': value }))
    expect((await client.headObject('one')).lastModified).toBe(value)
  })

  it.each(['', 'not-a-date', '2026-11-27T12:34:56Z', 'Fri, 27 Nov 2026 12:34:56 UTC',
    'Friday, 27-Nov-26 12:34:56 GMT', 'Fri Nov 27 12:34:56 2026', 'Fri, 27 nov 2026 12:34:56 GMT',
    'Thu, 27 Nov 2026 12:34:56 GMT', 'Fri, 31 Feb 2026 12:34:56 GMT', 'Wed, 29 Feb 2023 00:00:00 GMT',
    'Fri, 00 Nov 2026 12:34:56 GMT', 'Fri, 27 Nov 2026 24:00:00 GMT', 'Fri, 27 Nov 2026 12:60:00 GMT',
    'Fri, 27 Nov 2026 12:34:60 GMT', 'Fri, 7 Nov 2026 12:34:56 GMT'])('does not normalize an invalid Last-Modified %j into a fabricated timestamp', async (value) => {
    const { client } = clientFor(head({ 'Last-Modified': value }))
    expect((await client.headObject('one')).lastModified).toBeUndefined()
  })
})

describe('object property request cancellation', () => {
  it('rejects an already-aborted signal before issuing any request', async () => {
    const { client, fetcher } = clientFor(head({ 'Content-Length': '10' }))
    const controller = new AbortController()
    controller.abort()
    await expect(client.headObject('one', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('does not return late headers when a fetcher ignores cancellation', async () => {
    const pending = deferred()
    const fetcher = vi.fn<typeof fetch>(() => pending.promise)
    const client = new VaultClient('/v1', () => 'token', fetcher)
    const controller = new AbortController()
    const operation = client.headObject('one', controller.signal)
    const expectation = expect(operation).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    pending.resolve(head({ 'Content-Length': '42' }))
    await expectation
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][1]?.signal).toBe(controller.signal)
  })

  it('propagates a fetch AbortError without retry or fallback', async () => {
    const abort = new DOMException('aborted', 'AbortError')
    const fetcher = vi.fn<typeof fetch>(async () => { throw abort })
    const client = new VaultClient('/v1', () => 'token', fetcher)
    await expect(client.headObject('one', new AbortController().signal)).rejects.toBe(abort)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
