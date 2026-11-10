export interface SharePreview {
  body: Blob
  kind: 'text' | 'image'
  text?: string
  truncated: boolean
}

const textLimit = 64 * 1024
const imageLimit = 8 * 1024 * 1024

export function sharePreviewKind(contentType: string): 'text' | 'image' | undefined {
  const type = contentType.split(';')[0].trim().toLowerCase()
  if (['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(type)) return 'image'
  if (type.startsWith('text/') || ['application/json', 'application/xml'].includes(type)) return 'text'
  return undefined
}

// Never feed a capability URL to an embedded browser viewer. A single explicit
// GET is read with a local bound; HTML and XML are displayed only as plain text.
export async function readSharePreview(response: Response, signal: AbortSignal): Promise<SharePreview> {
  const type = response.headers.get('Content-Type') ?? ''
  const kind = sharePreviewKind(type)
  if (!kind || !response.body) {
    await response.body?.cancel()
    throw new Error('此文件暂不支持在线预览，请选择下载方式或联系分享者。')
  }
  const limit = kind === 'text' ? textLimit : imageLimit
  const reader = response.body.getReader()
  const chunks: BlobPart[] = []
  let size = 0
  let truncated = false
  try {
    while (true) {
      signal.throwIfAborted()
      const result = await reader.read()
      signal.throwIfAborted()
      if (result.done) break
      const remaining = limit - size
      if (result.value.byteLength > remaining) {
        if (kind === 'image') throw new Error('图片超过 8 MiB 预览上限，请选择下载方式。')
        chunks.push(result.value.slice(0, remaining))
        truncated = true
        await reader.cancel()
        break
      }
      chunks.push(result.value)
      size += result.value.byteLength
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  } finally {
    reader.releaseLock()
  }
  const body = new Blob(chunks, { type })
  return { body, kind, truncated, ...(kind === 'text' ? { text: await body.text() } : {}) }
}
