import { describe, expect, it, vi } from 'vitest'
import { VaultApiError, VaultClient } from '../../api/vault'
import { restoreSelection } from './restoreSelection'

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((accept) => { resolve = accept })
  return { promise, resolve }
}

describe('selected recycle-file restoration', () => {
  it('uses the existing restore route, encodes keys and preserves credentials', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{"status":"restored"}', { status: 200 }))
    const client = new VaultClient('/v1', () => 'original-token', fetcher)
    await expect(restoreSelection(client, ['docs/a b.txt'], () => true)).resolves.toEqual([
      { key: 'docs/a b.txt', status: 'success' },
    ])
    expect(fetcher.mock.calls[0][0]).toBe('/v1/files/docs/a%20b.txt/restore')
    expect(fetcher.mock.calls[0][1]?.method).toBe('POST')
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer original-token')
  })

  it('deduplicates keys and sends only one restore at a time', async () => {
    const first = deferred<void>()
    const restoreObject = vi.fn((key: string) => key === 'a' ? first.promise : Promise.resolve())
    const operation = restoreSelection({ restoreObject }, ['a', 'a', 'b'], () => true)
    expect(restoreObject.mock.calls).toEqual([['a']])
    first.resolve()
    await expect(operation).resolves.toEqual([{ key: 'a', status: 'success' }, { key: 'b', status: 'success' }])
    expect(restoreObject.mock.calls).toEqual([['a'], ['b']])
  })

  it('records forbidden/conflict/quota failures and continues to other keys', async () => {
    const restoreObject = vi.fn<(key: string) => Promise<void>>()
      .mockRejectedValueOnce(new VaultApiError(403, 'Forbidden', 'denied'))
      .mockRejectedValueOnce(new VaultApiError(412, 'PreconditionFailed', 'already exists'))
      .mockRejectedValueOnce(new VaultApiError(507, 'QuotaExceeded', 'quota exceeded'))
      .mockResolvedValueOnce(undefined)
    const results = await restoreSelection({ restoreObject }, ['denied', 'conflict', 'quota', 'ok'], () => true)
    expect(results).toEqual([
      { key: 'denied', status: 'failed', message: '服务端报告恢复失败。 denied' },
      { key: 'conflict', status: 'failed', message: '服务端报告恢复失败。 already exists' },
      { key: 'quota', status: 'failed', message: '服务端报告恢复失败。 quota exceeded' },
      { key: 'ok', status: 'success' },
    ])
  })

  it('does not start a cancelled selection', async () => {
    const restoreObject = vi.fn(async () => undefined)
    await expect(restoreSelection({ restoreObject }, ['a'], () => false)).resolves.toEqual([])
    expect(restoreObject).not.toHaveBeenCalled()
  })

  it('stops unsent keys when the scope changes while a request is in flight', async () => {
    let current = true
    const first = deferred<void>()
    const restoreObject = vi.fn(() => first.promise)
    const operation = restoreSelection({ restoreObject }, ['a', 'b'], () => current)
    current = false
    first.resolve()
    await expect(operation).resolves.toEqual([{ key: 'a', status: 'success' }])
    expect(restoreObject.mock.calls).toEqual([['a']])
  })

  it('snapshots exact key order and deduplicates without trimming, decoding or prototype lookup', async () => {
    const first = deferred<void>()
    const restoreObject = vi.fn((key: string) => key === 'first' ? first.promise : Promise.resolve())
    const keys = ['first', ' a%2Fb+?# ', 'a/b', 'a%2Fb', '__proto__', 'constructor', '资料/📦', 'a%2Fb']
    const expected = [...new Set(keys)]
    const operation = restoreSelection({ restoreObject }, keys, () => true)
    keys.push('not-in-original-snapshot')
    first.resolve()
    await expect(operation).resolves.toEqual(expected.map((key) => ({ key, status: 'success' })))
    expect(restoreObject.mock.calls.map(([key]) => key)).toEqual(expected)
  })

  it.each([
    [400, 'InvalidArgument'], [401, 'Unauthorized'], [403, 'AccessDenied'], [403, 'Forbidden'],
    [403, 'TenantDisabled'], [404, 'NotFound'], [409, 'Conflict'], [412, 'PreconditionFailed'],
    [413, 'BodyTooLarge'], [429, 'TooManyRequests'], [429, 'RateLimitExceeded'], [507, 'QuotaExceeded'],
  ])('records a concrete HTTP %s/%s rejection as server-reported failure', async (status, code) => {
    const restoreObject = vi.fn(async () => { throw new VaultApiError(Number(status), String(code), 'safe reason') })
    const [row] = await restoreSelection({ restoreObject }, ['one'], () => true)
    expect(row).toEqual({ key: 'one', status: 'failed', message: '服务端报告恢复失败。 safe reason' })
    expect(restoreObject).toHaveBeenCalledTimes(1)
  })

  it.each([
    new TypeError('connection interrupted'), new Error('unexpected restore result'),
    new DOMException('cancelled', 'AbortError'),
    new VaultApiError(403, 'HTTPError', 'proxy refused'), new VaultApiError(403, 'UnknownCode', 'unfamiliar'),
    new VaultApiError(408, 'Timeout', 'timed out'), new VaultApiError(425, 'TooEarly', 'too early'),
    new VaultApiError(500, 'InternalError', 'accounting failed'), new VaultApiError(503, 'Unavailable', 'unavailable'),
    new VaultApiError(504, 'Timeout', 'deadline elapsed'), new VaultApiError(507, 'HTTPError', 'proxy error'),
    new VaultApiError(507, 'OtherCode', 'not a quota acknowledgment'), new VaultApiError(500, 'QuotaExceeded', 'wrong status'),
    new VaultApiError(412, 'HTTPError', 'proxy conflict'),
  ])('keeps uncertain outcomes explicit and continues only with the other keys (%s)', async (reason) => {
    const restoreObject = vi.fn<(key: string) => Promise<void>>().mockRejectedValueOnce(reason).mockResolvedValue(undefined)
    const rows = await restoreSelection({ restoreObject }, ['uncertain', 'next'], () => true)
    expect(rows[0]).toMatchObject({ key: 'uncertain', status: 'unknown' })
    expect(rows[0].message).toContain('核对对象当前状态')
    expect(rows[1]).toEqual({ key: 'next', status: 'success' })
    expect(restoreObject.mock.calls).toEqual([['uncertain'], ['next']])
  })

  it.each([
    'request failed https://example.invalid/files/a?token=synthetic-secret',
    '<html>synthetic-secret</html>', 'Authorization: Bearer synthetic-secret',
    'X-Aero-Share-Password: synthetic-secret',
  ])('sanitizes diagnostics without echoing credentials or page content (%s)', async (message) => {
    const restoreObject = vi.fn(async () => { throw new VaultApiError(403, 'AccessDenied', message) })
    const [row] = await restoreSelection({ restoreObject }, ['one'], () => true)
    expect(row.status).toBe('failed')
    expect(row.message).toContain('详细信息已隐藏')
    expect(row.message).not.toContain('synthetic-secret')
  })

  it('does not echo arbitrary thrown values or retry an uncertain item', async () => {
    const restoreObject = vi.fn(async () => { throw 'synthetic-secret' })
    const rows = await restoreSelection({ restoreObject }, ['one', 'one'], () => true)
    expect(rows).toEqual([{ key: 'one', status: 'unknown', message: '恢复结果尚未确认，请核对对象当前状态后再决定是否重试。' }])
    expect(JSON.stringify(rows)).not.toContain('synthetic-secret')
    expect(restoreObject).toHaveBeenCalledTimes(1)
  })

  it('treats malformed successful REST acknowledgments as uncertain and continues to the next key', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{"status":"restored"}', { status: 200 }))
    const client = new VaultClient('/v1', () => 'token', fetcher)
    const rows = await restoreSelection(client, ['malformed', 'ok'], () => true)
    expect(rows[0]).toMatchObject({ key: 'malformed', status: 'unknown' })
    expect(rows[1]).toEqual({ key: 'ok', status: 'success' })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('does not send unattempted remaining keys after a scope change and a late rejection', async () => {
    let current = true
    let reject!: (reason: unknown) => void
    const first = new Promise<void>((_resolve, refuse) => { reject = refuse })
    const restoreObject = vi.fn(() => first)
    const operation = restoreSelection({ restoreObject }, ['sent', 'unattempted'], () => current)
    current = false
    reject(new TypeError('late network failure'))
    const rows = await operation
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ key: 'sent', status: 'unknown' })
    expect(restoreObject.mock.calls).toEqual([['sent']])
  })
})
