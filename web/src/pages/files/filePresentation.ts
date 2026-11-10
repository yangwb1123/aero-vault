export type FileKind = 'image' | 'pdf' | 'document' | 'sheet' | 'slides' | 'text' | 'code' | 'archive' | 'audio' | 'video' | 'file'

export interface FileTypePresentation {
  kind: FileKind
  label: string
}

const fileTypes: Record<string, FileTypePresentation> = {
  pdf: { kind: 'pdf', label: 'PDF 文档' },
  doc: { kind: 'document', label: 'Word 文档' },
  docx: { kind: 'document', label: 'Word 文档' },
  odt: { kind: 'document', label: '文本资料' },
  xls: { kind: 'sheet', label: '电子表格' },
  xlsx: { kind: 'sheet', label: '电子表格' },
  csv: { kind: 'sheet', label: 'CSV 表格' },
  ppt: { kind: 'slides', label: '演示文稿' },
  pptx: { kind: 'slides', label: '演示文稿' },
  txt: { kind: 'text', label: '文本文件' },
  md: { kind: 'text', label: 'Markdown 文档' },
  json: { kind: 'code', label: 'JSON 文件' },
  zip: { kind: 'archive', label: '压缩归档' },
  gz: { kind: 'archive', label: '压缩归档' },
  tar: { kind: 'archive', label: '压缩归档' },
  '7z': { kind: 'archive', label: '压缩归档' },
}

const mimeTypes: Record<string, FileTypePresentation> = {
  'application/pdf': fileTypes.pdf,
  'application/msword': fileTypes.docx,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': fileTypes.docx,
  'application/vnd.oasis.opendocument.text': fileTypes.odt,
  'application/vnd.ms-excel': fileTypes.xlsx,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': fileTypes.xlsx,
  'application/vnd.ms-powerpoint': fileTypes.pptx,
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': fileTypes.pptx,
  'application/json': fileTypes.json,
  'application/zip': fileTypes.zip,
  'application/gzip': fileTypes.gz,
  'application/x-tar': fileTypes.tar,
  'application/x-7z-compressed': fileTypes['7z'],
  'text/csv': fileTypes.csv,
  'text/markdown': fileTypes.md,
}

const familyTypes: Record<string, FileTypePresentation> = {
  image: { kind: 'image', label: '图片' },
  audio: { kind: 'audio', label: '音频' },
  video: { kind: 'video', label: '视频' },
  text: { kind: 'text', label: '文本文件' },
}

/** Labels are display hints; the original Key and declared MIME stay untouched. */
export function describeFileType(contentType: string | undefined, key: string): FileTypePresentation {
  const mime = (contentType ?? '').split(';', 1)[0].trim().toLowerCase()
  if (Object.hasOwn(mimeTypes, mime)) return mimeTypes[mime]
  const family = mime.split('/', 1)[0]
  if (Object.hasOwn(familyTypes, family)) return familyTypes[family]
  if (['', 'application/octet-stream'].includes(mime)) {
    const name = key.slice(key.lastIndexOf('/') + 1)
    const dot = name.lastIndexOf('.')
    if (dot <= 0) return { kind: 'file', label: '文件' }
    const extension = name.slice(dot + 1).toLowerCase()
    if (Object.hasOwn(fileTypes, extension)) return fileTypes[extension]
  }
  return { kind: 'file', label: '文件' }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '大小未知'
  if (bytes < 1024) return `${bytes.toLocaleString('zh-CN')} B`
  const units = ['KiB', 'MiB', 'GiB', 'TiB', 'PiB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)) - 1, units.length - 1)
  const value = bytes / 1024 ** (index + 1)
  return `${value.toLocaleString('zh-CN', { maximumFractionDigits: 1 })} ${units[index]}`
}

export function exactFileSize(bytes: number): string {
  return Number.isFinite(bytes) && bytes >= 0 ? `${bytes.toLocaleString('zh-CN')} 字节` : '大小未知'
}

export function presentFileTime(value: string): { label: string; title: string; dateTime?: string } {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return { label: '时间未知', title: '未提供有效更新时间' }
  const dateTime = date.toISOString()
  return {
    label: date.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
    title: `${date.toLocaleString('zh-CN')} · ${dateTime}`,
    dateTime,
  }
}
