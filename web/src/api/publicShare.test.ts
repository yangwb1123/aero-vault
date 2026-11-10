import { afterEach, describe, expect, it, vi } from 'vitest'
import { inspectShare, readSharedFile, shareRecipientURL, validateShareToken } from './publicShare'

afterEach(() => vi.unstubAllGlobals())

function transport(response = new Response(null, { headers: { 'Content-Type': 'text/plain', 'Content-Length': '12' } })) {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response)
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

describe('share tokens and recipient links', () => {
  it('accepts only one to 512 literal base64url characters', () => {
    expect(validateShareToken('a')).toBe(true)
    expect(validateShareToken('A-z_09')).toBe(true)
    expect(validateShareToken('a'.repeat(512))).toBe(true)
    for (const token of ['', 'a'.repeat(513), 'a/b', '../token', 'a?download=1', 'a#fragment',
      'a%2Fb', 'a b', 'a\n', 'a\r', 'a\u2028', '中文', 'https://example.com', undefined, 123]) {
      expect(validateShareToken(token)).toBe(false)
    }
  })

  it('uses the current origin and fixed recipient route without carrying a password', () => {
    expect(shareRecipientURL('abc_-09')).toBe(`${window.location.origin}/ui/#/share/abc_-09`)
    expect(shareRecipientURL('abc?password=secret')).toBeUndefined()
    expect(shareRecipientURL('https://elsewhere.example/token')).toBeUndefined()
  })

  it('rejects invalid tokens and actions before making a request', async () => {
    const fetcher = transport()
    await expect(inspectShare('a/b', 'password', 'preview')).rejects.toThrow('分享链接无效。')
    await expect(readSharedFile('valid', '', 'other' as 'preview')).rejects.toThrow('分享请求无效。')
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('explicit public share requests', () => {
  it('inspects preview with exactly one HEAD and no ordinary credentials or body reads', async () => {
    const response = new Response('must not read', { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': '12' } })
    const text = vi.spyOn(response, 'text')
    const blob = vi.spyOn(response, 'blob')
    const fetcher = transport(response)
    const controller = new AbortController()
    await expect(inspectShare('valid_-', 'literal +% password', 'preview', controller.signal)).resolves.toEqual({
      contentType: 'text/plain; charset=utf-8', size: 12, filename: '分享文件',
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0]).toEqual(['/share/valid_-', {
      method: 'HEAD', headers: { 'X-Aero-Share-Password': 'literal +% password' }, signal: controller.signal,
      credentials: 'omit', mode: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
    }])
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).has('Authorization')).toBe(false)
    expect(text).not.toHaveBeenCalled()
    expect(blob).not.toHaveBeenCalled()
  })

  it('uses the download action on HEAD and derives a safe server filename', async () => {
    const fetcher = transport(new Response(null, { headers: {
      'Content-Disposition': "attachment; filename*=UTF-8''%E8%B5%84%E6%96%99.txt", 'Content-Length': '0',
    } }))
    await expect(inspectShare('token', '', 'download')).resolves.toEqual({
      contentType: 'application/octet-stream', size: 0, filename: '资料.txt',
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toBe('/share/token?download=1')
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).has('X-Aero-Share-Password')).toBe(false)
  })

  it.each(['-1', '1.5', 'unknown', '9007199254740992'])('ignores an invalid or imprecise content length %s', async (size) => {
    transport(new Response(null, { headers: { 'Content-Length': size } }))
    expect((await inspectShare('token', undefined, 'preview')).size).toBeUndefined()
  })

  it.each(['preview', 'download'] as const)('reads %s only with one explicit GET and returns the original Response', async (action) => {
    const response = new Response('original body')
    const blob = vi.spyOn(response, 'blob')
    const fetcher = transport(response)
    const controller = new AbortController()
    expect(await readSharedFile('token', 'password', action, controller.signal)).toBe(response)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toBe(`/share/token${action === 'download' ? '?download=1' : ''}`)
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: 'GET', signal: controller.signal,
      credentials: 'omit', mode: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' })
    expect(blob).not.toHaveBeenCalled()
  })
})

describe('safe errors and cancellation', () => {
  it.each([
    [400, '密码或请求无效'], [403, '此访问方式不被允许'], [404, '分享不存在'],
    [410, '分享已撤销、到期或达到使用次数上限'], [429, '请求过于频繁'],
    [503, '分享服务暂时不可用'], [500, '暂时无法读取分享'],
  ])('maps HTTP %s to a fixed message without reading or echoing the body', async (status, message) => {
    const response = new Response('secret token password backend diagnostic', { status: Number(status) })
    const text = vi.spyOn(response, 'text')
    const json = vi.spyOn(response, 'json')
    const fetcher = transport(response)
    await expect(readSharedFile('token', 'password', 'preview')).rejects.toThrow(String(message))
    expect(text).not.toHaveBeenCalled()
    expect(json).not.toHaveBeenCalled()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('does not expose or retry a transport failure', async () => {
    const fetcher = vi.fn(async () => { throw new Error('secret capability + password in raw network error') })
    vi.stubGlobal('fetch', fetcher)
    await expect(inspectShare('token', 'password', 'preview')).rejects.toThrow('暂时无法读取分享，请稍后重试。')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('rejects a pre-cancelled request without fetching or echoing an abort reason', async () => {
    const fetcher = transport()
    const controller = new AbortController()
    controller.abort(new Error('secret password'))
    await expect(readSharedFile('token', '', 'preview', controller.signal)).rejects.toMatchObject({
      name: 'AbortError', message: '分享请求已取消。',
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('discards a late response when a transport ignores cancellation', async () => {
    let resolve: (response: Response) => void = () => undefined
    const pending = new Promise<Response>((accept) => { resolve = accept })
    const fetcher = vi.fn(() => pending)
    vi.stubGlobal('fetch', fetcher)
    const controller = new AbortController()
    const request = readSharedFile('token', '', 'preview', controller.signal)
    controller.abort()
    const response = new Response('late body')
    const cancel = vi.spyOn(response.body!, 'cancel')
    resolve(response)
    await expect(request).rejects.toMatchObject({ name: 'AbortError' })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})

describe('UTF-8 share password headers', () => {
  it.each(['中文密码🔐', 'é', '中文 é +% 🔐', 'ASCII +% password'])(
    'preserves the original password as UTF-8 bytes without trimming: %s', async (password) => {
      const fetcher = transport()
      await inspectShare('token', password, 'preview')
      const [url, init] = fetcher.mock.calls[0]
      const raw = (init?.headers as Record<string, string>)['X-Aero-Share-Password']
      const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0))
      expect(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).toBe(password)
      expect([...raw].every((character) => character.charCodeAt(0) <= 255)).toBe(true)
      if (/^[\x20-\x7e]+$/.test(password)) expect(raw).toBe(password)
      expect(url).toBe('/share/token')
      expect(String(url)).not.toContain(password)
      expect(fetcher).toHaveBeenCalledTimes(1)
    },
  )

  it('uses the same UTF-8 encoding for an explicit download GET', async () => {
    const fetcher = transport()
    const password = 'é中文🔐'
    await readSharedFile('token', password, 'download')
    const headers = new Headers(fetcher.mock.calls[0][1]?.headers)
    const raw = headers.get('X-Aero-Share-Password')!
    expect(new TextDecoder().decode(Uint8Array.from(raw, (character) => character.charCodeAt(0)))).toBe(password)
    expect(fetcher.mock.calls[0][0]).toBe('/share/token?download=1')
    expect(headers.has('Authorization')).toBe(false)
  })

  it.each([' private中文🔐', 'private中文🔐 ', ' private中文🔐 '])(
    'rejects edge ASCII spaces without silently trimming or sending the password (%j)', async (password) => {
      const fetcher = transport()
      const message = '密码首尾包含空格，当前接收页无法原样发送，请联系分享者重新创建分享链接。'
      await expect(inspectShare('token', password, 'preview')).rejects.toMatchObject({ message })
      await expect(readSharedFile('token', password, 'download')).rejects.toMatchObject({ message })
      expect(message).not.toContain(password.trim())
      expect(fetcher).not.toHaveBeenCalled()
    },
  )

  it.each(['\r', '\n', '\r\nInjected: value', '\0', '\t', '\u001f', '\u007f', '\u0085', '\u2028', '\u2029'])(
    'rejects a control character before fetching with a fixed safe message (%j)', async (control) => {
      const fetcher = transport()
      const password = `private${control}password`
      const message = '密码包含不能用于此访问方式的控制字符，请联系分享者。'
      await expect(inspectShare('token', password, 'preview')).rejects.toMatchObject({ message })
      await expect(readSharedFile('token', password, 'download')).rejects.toMatchObject({ message })
      expect(fetcher).not.toHaveBeenCalled()
    },
  )
})
