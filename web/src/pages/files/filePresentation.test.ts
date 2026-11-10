import { describe, expect, it } from 'vitest'
import { describeFileType, exactFileSize, formatFileSize, presentFileTime } from './filePresentation'

describe('file type display hints', () => {
  it.each([
    ['IMAGE/PNG; charset=binary', 'misleading.zip', '图片'],
    ['application/pdf', 'photo.jpg', 'PDF 文档'],
    ['text/plain', 'invoice.pdf', '文本文件'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'sheet', '电子表格'],
    ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'slides', '演示文稿'],
    ['application/json', 'response', 'JSON 文件'],
    ['audio/mpeg', 'recording', '音频'],
    ['video/mp4', 'recording', '视频'],
    ['application/octet-stream', 'REPORT.PDF', 'PDF 文档'],
    [undefined, 'archive.tar.gz', '压缩归档'],
    ['application/x-custom', 'report.pdf', '文件'],
    [undefined, 'hasOwnProperty', '文件'],
    [undefined, 'toString', '文件'],
    [undefined, 'pdf', '文件'],
    [undefined, 'folder.doc/pdf', '文件'],
    [undefined, '.pdf', '文件'],
    [undefined, ' docs/report.pdf ', '文件'],
  ])('describes MIME %s and literal key %s as %s', (mime, key, label) => {
    expect(describeFileType(mime, key).label).toBe(label)
  })
})

describe('readable file measurements', () => {
  it.each([
    [0, '0 B', '0 字节'],
    [1023, '1,023 B', '1,023 字节'],
    [1024, '1 KiB', '1,024 字节'],
    [1536, '1.5 KiB', '1,536 字节'],
    [1048576, '1 MiB', '1,048,576 字节'],
    [1099511627776, '1 TiB', '1,099,511,627,776 字节'],
  ])('keeps exact bytes available for %s', (bytes, short, exact) => {
    expect(formatFileSize(bytes)).toBe(short)
    expect(exactFileSize(bytes)).toBe(exact)
  })

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('does not present an invalid size as zero: %s', (bytes) => {
    expect(formatFileSize(bytes)).toBe('大小未知')
    expect(exactFileSize(bytes)).toBe('大小未知')
  })

  it('provides an exact unambiguous timestamp alongside the local display', () => {
    const time = presentFileTime('2026-11-01T10:15:30.123+08:00')
    expect(time.dateTime).toBe('2026-11-01T02:15:30.123Z')
    expect(time.title).toContain('2026-11-01T02:15:30.123Z')
    expect(time.label).not.toContain('Invalid')
  })

  it.each(['', 'not-a-time'])('handles absent or invalid timestamps without crashing: %s', (value) => {
    expect(presentFileTime(value)).toEqual({ label: '时间未知', title: '未提供有效更新时间' })
  })
})
