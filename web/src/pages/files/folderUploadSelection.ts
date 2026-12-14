import type { IrisFileUploadFile } from '@iris-ui-kit/react'

export const MAX_UPLOAD_FILES = 20
export const FOLDER_UPLOAD_LIMIT_MESSAGE = `最多选择 ${MAX_UPLOAD_FILES} 个文件，请减少选择后重试。`

const INVALID_PATH_MESSAGE = '文件夹包含无法原样保留相对路径的文件，请重新选择。'

function invalidPathCharacters(path: string): boolean {
  // Backslashes can become separators on local storage; lone surrogates cannot be URI encoded.
  return path.includes('\\') || path.includes('\0') || /[\uD800-\uDFFF]/u.test(path)
}

function invalidPathSegment(segment: string): boolean {
  return segment === '' || segment === '.'
}

function folderFileError(file: File | undefined): string | undefined {
  const path = file?.webkitRelativePath
  if (typeof path !== 'string' || !path) return INVALID_PATH_MESSAGE
  if (invalidPathCharacters(path) || path.includes('..')) return INVALID_PATH_MESSAGE
  const segments = path.split('/')
  const leaf = segments[segments.length - 1]
  if (segments.length < 2 || segments.some(invalidPathSegment) || leaf !== file?.name) return INVALID_PATH_MESSAGE
  return undefined
}

/** Append exact native relative paths; existing upload intents resolve duplicate targets. */
export function selectFolderFiles(current: IrisFileUploadFile[], incoming: ArrayLike<File>): { files: IrisFileUploadFile[] } | { error: string } {
  if (current.length + incoming.length > MAX_UPLOAD_FILES) return { error: FOLDER_UPLOAD_LIMIT_MESSAGE }
  if (incoming.length === 0) return { error: '所选文件夹未提供文件，空目录不会被上传。' }
  const entries: IrisFileUploadFile[] = []
  for (let index = 0; index < incoming.length; index++) {
    const file = incoming[index]
    const error = folderFileError(file)
    if (error) return { error }
    entries.push({ file, name: file.webkitRelativePath, size: file.size, type: file.type })
  }
  return { files: [...current, ...entries] }
}
