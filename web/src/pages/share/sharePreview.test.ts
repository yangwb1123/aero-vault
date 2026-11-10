import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readSharePreview, sharePreviewKind } from './sharePreview'

beforeEach(() => {
  // jsdom's Blob lacks the browser-standard text() method.
  vi.stubGlobal('Blob', class extends Blob {
    text(): Promise<string> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsText(this)
      })
    }
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
const controller = () => new AbortController()

function streamResponse(parts: Uint8Array[], type: string) {
  const cancel = vi.fn()
  const stream = new ReadableStream<Uint8Array>({
    start(source) { for (const part of parts) source.enqueue(part) },
    cancel,
  })
  return { response: new Response(stream, { headers: { 'Content-Type': type } }), cancel }
}

describe('bounded share preview types', () => {
  it.each(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])('allows a supported raster image: %s', (type) => {
    expect(sharePreviewKind(type)).toBe('image')
  })
  it.each(['text/html', 'text/plain; charset=UTF-8', 'application/xml', 'application/json'])('classifies active/text formats as text only: %s', (type) => {
    expect(sharePreviewKind(type)).toBe('text')
  })
  it.each(['image/svg+xml', 'application/pdf', 'application/octet-stream', '', 'video/mp4'])('does not embed unsupported content: %s', (type) => {
    expect(sharePreviewKind(type)).toBeUndefined()
  })

  it('preserves HTML markup as literal text', async () => {
    const markup = '<script>alert("not executed")</script><h1>Title</h1>'
    const result = await readSharePreview(new Response(markup, { headers: { 'Content-Type': 'text/html' } }), controller().signal)
    expect(result).toMatchObject({ kind: 'text', truncated: false, text: markup })
    expect(result.body.size).toBe(new TextEncoder().encode(markup).byteLength)
  })

  it('cancels an SVG body before reading any bytes even if a previous HEAD claimed a different type', async () => {
    const response = new Response('<svg onload="alert(1)"/>', { headers: { 'Content-Type': 'image/svg+xml' } })
    const cancel = vi.spyOn(response.body!, 'cancel')
    const getReader = vi.spyOn(response.body!, 'getReader')
    await expect(readSharePreview(response, controller().signal)).rejects.toThrow('暂不支持在线预览')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(getReader).not.toHaveBeenCalled()
  })
})

describe('share preview body limits and cancellation', () => {
  it('reads a small raster into a Blob without interpreting it as markup', async () => {
    const response = new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } })
    const result = await readSharePreview(response, controller().signal)
    expect(result).toMatchObject({ kind: 'image', truncated: false })
    expect(result.text).toBeUndefined()
    expect(result.body.size).toBe(3)
    expect(result.body.type).toBe('image/png')
  })

  it('truncates text at 64 KiB and cancels the unread response', async () => {
    const { response, cancel } = streamResponse([new Uint8Array(64 * 1024).fill(65), new Uint8Array([66])], 'text/plain')
    const result = await readSharePreview(response, controller().signal)
    expect(result.body.size).toBe(64 * 1024)
    expect(result).toMatchObject({ kind: 'text', truncated: true, text: 'A'.repeat(64 * 1024) })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(response.body!.locked).toBe(false)
  })

  it('does not trust a small Content-Length when the actual image exceeds 8 MiB', async () => {
    const { response, cancel } = streamResponse([new Uint8Array(8 * 1024 * 1024), new Uint8Array([1])], 'image/jpeg')
    response.headers.set('Content-Length', '4')
    await expect(readSharePreview(response, controller().signal)).rejects.toThrow('图片超过 8 MiB')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(response.body!.locked).toBe(false)
  })

  it('accepts an image exactly at the limit without marking it truncated', async () => {
    const result = await readSharePreview(new Response(new Uint8Array(8 * 1024 * 1024), {
      headers: { 'Content-Type': 'image/png' },
    }), controller().signal)
    expect(result.body.size).toBe(8 * 1024 * 1024)
    expect(result.truncated).toBe(false)
  })

  it('rejects a pre-cancelled read and releases its response stream', async () => {
    const { response, cancel } = streamResponse([new Uint8Array([65])], 'text/plain')
    const source = controller()
    source.abort()
    await expect(readSharePreview(response, source.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(response.body!.locked).toBe(false)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('discards a chunk received after cancellation rather than returning a preview', async () => {
    let enqueue: ((data: Uint8Array) => void) | undefined
    const cancel = vi.fn()
    const response = new Response(new ReadableStream<Uint8Array>({
      start(source) { enqueue = (data) => source.enqueue(data) },
      cancel,
    }), { headers: { 'Content-Type': 'text/plain' } })
    const source = controller()
    const result = readSharePreview(response, source.signal)
    source.abort()
    enqueue!(new Uint8Array([65]))
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(response.body!.locked).toBe(false)
  })
})
