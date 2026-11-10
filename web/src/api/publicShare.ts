import { filenameFromDisposition } from '../download'

export type ShareAction = 'preview' | 'download'

export interface ShareInspection {
  contentType: string
  size?: number
  filename: string
}

export function validateShareToken(token: unknown): token is string {
  return typeof token === 'string' && token.length >= 1 && token.length <= 512 &&
    !/[^A-Za-z0-9_-]/.test(token)
}

export function shareRecipientURL(token: string): string | undefined {
  if (!validateShareToken(token)) return undefined
  try {
    const url = new URL('/ui/', window.location.origin)
    url.hash = `/share/${token}`
    return url.href
  } catch {
    return undefined
  }
}

export async function inspectShare(
  token: string, password: string | undefined, action: ShareAction, signal?: AbortSignal,
): Promise<ShareInspection> {
  const response = await requestShare('HEAD', token, password, action, signal)
  const rawSize = response.headers.get('Content-Length')
  const size = rawSize !== null && /^[0-9]+$/.test(rawSize) ? Number(rawSize) : undefined
  return {
    contentType: response.headers.get('Content-Type') || 'application/octet-stream',
    size: size !== undefined && Number.isSafeInteger(size) ? size : undefined,
    filename: filenameFromDisposition(response, '分享文件'),
  }
}

export function readSharedFile(
  token: string, password: string | undefined, action: ShareAction, signal?: AbortSignal,
): Promise<Response> {
  return requestShare('GET', token, password, action, signal)
}

async function requestShare(
  method: 'HEAD' | 'GET', token: string, password: string | undefined, action: ShareAction, signal?: AbortSignal,
): Promise<Response> {
  if (!validateShareToken(token)) throw new Error('分享链接无效。')
  if (action !== 'preview' && action !== 'download') throw new Error('分享请求无效。')
  if (signal?.aborted) throw cancelledShare()
  const headers = sharePasswordHeaders(password)
  let response: Response
  try {
    response = await fetch(`/share/${token}${action === 'download' ? '?download=1' : ''}`, {
      method, headers, signal,
      credentials: 'omit', mode: 'same-origin', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
  } catch {
    if (signal?.aborted) throw cancelledShare()
    throw new Error('暂时无法读取分享，请稍后重试。')
  }
  if (signal?.aborted) {
    discardBody(response)
    throw cancelledShare()
  }
  if (!response.ok) {
    discardBody(response)
    throw new Error(shareStatusMessage(response.status))
  }
  return response
}

function sharePasswordHeaders(password: string | undefined): HeadersInit {
  if (!password) return {}
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(password)) {
    throw new Error('密码包含不能用于此访问方式的控制字符，请联系分享者。')
  }
  if (password.startsWith(' ') || password.endsWith(' ')) {
    throw new Error('密码首尾包含空格，当前接收页无法原样发送，请联系分享者重新创建分享链接。')
  }
  // Fetch accepts ByteString header values; Go compares the original UTF-8 bytes.
  // Encode every non-ASCII character too, including Latin-1 characters such as é.
  let value = ''
  for (const byte of new TextEncoder().encode(password)) value += String.fromCharCode(byte)
  return { 'X-Aero-Share-Password': value }
}

function cancelledShare(): DOMException {
  return new DOMException('分享请求已取消。', 'AbortError')
}

function discardBody(response: Response): void {
  try { void response.body?.cancel().catch(() => undefined) } catch { /* No response bytes are read. */ }
}

function shareStatusMessage(status: number): string {
  switch (status) {
    case 400: return '密码或请求无效，请检查后重试。'
    case 403: return '此访问方式不被允许，或访问受到限制。'
    case 404: return '分享不存在。'
    case 410: return '分享已撤销、到期或达到使用次数上限。'
    case 429: return '请求过于频繁，请稍后重试。'
    case 503: return '分享服务暂时不可用，请稍后重试。'
    default: return '暂时无法读取分享，请稍后重试。'
  }
}
