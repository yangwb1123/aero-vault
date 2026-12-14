import { objectReadPath } from './objectReadPath'

export interface ObjectProperties {
  sizeBytes?: bigint
  contentType?: string
  lastModified?: string
  etag?: string
  contentEncoding?: string
  storageClass?: string
}

type PropertiesRequest = (path: string, init?: RequestInit) => Promise<Response>
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const httpDate = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/

function sizeBytes(value: string | null): bigint | undefined {
  return value !== null && /^[0-9]+$/.test(value) ? BigInt(value) : undefined
}

export function parseObjectLastModified(value: string | undefined): Date | undefined {
  const parts = httpDate.exec(value ?? '')
  if (!parts) return undefined
  const date = new Date(0)
  date.setUTCFullYear(Number(parts[3]), months.indexOf(parts[2]), Number(parts[1]))
  date.setUTCHours(Number(parts[4]), Number(parts[5]), Number(parts[6]), 0)
  return date.toUTCString() === value ? date : undefined
}

/** HEAD reports this current object's headers without consuming a content body. */
export async function readObjectProperties(request: PropertiesRequest, key: string, signal?: AbortSignal): Promise<ObjectProperties> {
  signal?.throwIfAborted()
  const response = await request(objectReadPath(key, 'content'), {
    method: 'HEAD', cache: 'no-store', signal, headers: { Accept: '*/*' },
  })
  signal?.throwIfAborted()
  if (response.status !== 200) throw new Error('对象属性响应未确认，请稍后重试读取。')
  const { headers } = response
  const lastModified = headers.get('Last-Modified') ?? undefined
  return {
    sizeBytes: sizeBytes(headers.get('Content-Length')),
    contentType: headers.get('Content-Type') ?? undefined,
    lastModified: parseObjectLastModified(lastModified) ? lastModified : undefined,
    etag: headers.get('ETag') ?? undefined,
    contentEncoding: headers.get('Content-Encoding') ?? undefined,
    storageClass: headers.get('X-Storage-Class') ?? undefined,
  }
}
