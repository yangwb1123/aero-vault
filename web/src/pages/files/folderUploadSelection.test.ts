import { describe, expect, it } from 'vitest'
import type { IrisFileUploadFile } from '@iris-ui-kit/react'
import { FOLDER_UPLOAD_LIMIT_MESSAGE, MAX_UPLOAD_FILES, selectFolderFiles } from './folderUploadSelection'

function folderFile(path: string, name = path.slice(path.lastIndexOf('/') + 1)): File {
  const file = new File(['资料📦'], name, { type: 'text/plain', lastModified: 123456789 })
  Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return file
}

function entry(file: File): IrisFileUploadFile {
  return { file, name: file.name, size: file.size, type: file.type }
}

describe('native folder upload selection', () => {
  it('appends the exact top-level relative path and keeps the original File and metadata', () => {
    const existing = Object.freeze(entry(new File(['old'], 'old.txt')))
    const current = [existing]
    Object.freeze(current)
    const file = folderFile(' 资料 📦 /子目录/ %2F+?#é e\u0301.txt ')
    const incoming = Object.freeze([file])
    const result = selectFolderFiles(current, incoming)
    expect('files' in result).toBe(true)
    if (!('files' in result)) throw new Error('expected selection')
    expect(result.files).not.toBe(current)
    expect(result.files[0]).toBe(existing)
    expect(result.files[1]).toEqual({ file, name: file.webkitRelativePath, size: file.size, type: file.type })
    expect(result.files[1].file).toBe(file)
    expect(result.files[1].file.lastModified).toBe(123456789)
    expect(current).toEqual([existing])
    expect(incoming).toEqual([file])
  })

  it('accepts native FileList-shaped indexed input without requiring an iterator', () => {
    const first = folderFile('root/a.txt')
    const second = folderFile('root/nested/b.txt')
    const result = selectFolderFiles([], { 0: first, 1: second, length: 2 })
    expect(result).toEqual({ files: [
      { file: first, name: 'root/a.txt', size: first.size, type: first.type },
      { file: second, name: 'root/nested/b.txt', size: second.size, type: second.type },
    ] })
  })

  it('retains duplicate paths and distinct File references for the existing intent conflict model', () => {
    const first = folderFile('root/same.txt')
    const second = folderFile('root/same.txt')
    const result = selectFolderFiles([], [first, second, first])
    if (!('files' in result)) throw new Error('expected selection')
    expect(result.files.map((item) => item.name)).toEqual(['root/same.txt', 'root/same.txt', 'root/same.txt'])
    expect(result.files.map((item) => item.file)).toEqual([first, second, first])
    expect(result.files[0].file).not.toBe(result.files[1].file)
    expect(result.files[0].file).toBe(result.files[2].file)
  })

  it('preserves literal encoded separators, dots, prototype names, Unicode forms and whitespace', () => {
    const paths = ['root/%2F%2e%2E%00.txt', 'root/a+b.txt', 'root/A.txt', 'root/a.txt',
      'root/é.txt', 'root/e\u0301.txt', ' / / ', 'root/__proto__', 'root/constructor',
      'root/toString', 'root/.hidden', 'root/TAGS', 'tags/nested.txt', 'root/tab\tline\r\n.txt']
    const result = selectFolderFiles([], paths.map((path) => folderFile(path)))
    if (!('files' in result)) throw new Error('expected selection')
    expect(result.files.map((item) => item.name)).toEqual(paths)
  })

  it('accepts exactly twenty files including the current selection without mutating it', () => {
    expect(MAX_UPLOAD_FILES).toBe(20)
    const current = [entry(new File(['old'], 'old.txt'))]
    const incoming = Array.from({ length: MAX_UPLOAD_FILES - 1 }, (_, index) => folderFile(`root/${index}.txt`))
    const result = selectFolderFiles(current, incoming)
    if (!('files' in result)) throw new Error('expected selection')
    expect(result.files).toHaveLength(MAX_UPLOAD_FILES)
    expect(result.files[0]).toBe(current[0])
    expect(current).toHaveLength(1)
    expect(incoming).toHaveLength(MAX_UPLOAD_FILES - 1)
  })

  it('checks the combined cap before reading incoming files or copying the current selection', () => {
    const current = new Proxy([entry(new File(['old'], 'old.txt'))], {
      get(target, property, receiver) {
        if (property === Symbol.iterator) throw new Error('must not copy the current selection')
        return Reflect.get(target, property, receiver)
      },
    })
    const incoming: ArrayLike<File> = {
      length: MAX_UPLOAD_FILES,
      get 0(): File { throw new Error('must not read incoming files') },
    }
    expect(selectFolderFiles(current, incoming)).toEqual({ error: FOLDER_UPLOAD_LIMIT_MESSAGE })
    expect(selectFolderFiles([], { length: MAX_UPLOAD_FILES + 1 })).toEqual({ error: FOLDER_UPLOAD_LIMIT_MESSAGE })
  })

  it('rejects an empty delivered list without treating it as an uploaded empty directory', () => {
    const current = [entry(new File(['old'], 'old.txt'))]
    expect(selectFolderFiles(current, [])).toEqual({ error: '所选文件夹未提供文件，空目录不会被上传。' })
    expect(current).toHaveLength(1)
  })

  it.each([
    ['', 'plain.txt'],
    ['plain.txt', 'plain.txt'],
    ['/root/file.txt', 'file.txt'],
    ['root//file.txt', 'file.txt'],
    ['root/file.txt/', ''],
    ['./file.txt', 'file.txt'],
    ['root/./file.txt', 'file.txt'],
    ['root/../file.txt', 'file.txt'],
    ['root/report..txt', 'report..txt'],
    ['ro..ot/file.txt', 'file.txt'],
    ['root\\nested/file.txt', 'file.txt'],
    ['root/file\\name.txt', 'file\\name.txt'],
    ['root/nu\0ll.txt', 'nu\0ll.txt'],
    ['ro\0ot/file.txt', 'file.txt'],
    ['root/\uD800.txt', '\uD800.txt'],
    ['root/\uDC00.txt', '\uDC00.txt'],
    ['root/other.txt', 'file.txt'],
  ])('rejects the entire incoming selection for ambiguous relative path %j', (path, name) => {
    const existing = Object.freeze(entry(new File(['old'], 'old.txt')))
    const current = [existing]
    Object.freeze(current)
    const valid = folderFile('root/valid.txt')
    const incoming = Object.freeze([valid, folderFile(path, name)])
    const result = selectFolderFiles(current, incoming)
    expect(result).toEqual({ error: '文件夹包含无法原样保留相对路径的文件，请重新选择。' })
    expect(current).toEqual([existing])
    expect(incoming[0]).toBe(valid)
    expect(incoming).toHaveLength(2)
  })

  it('rejects absent, non-string or missing FileList entries rather than flattening to File.name', () => {
    const missing = new File(['bytes'], 'plain.txt')
    const malformed = new File(['bytes'], 'plain.txt')
    Object.defineProperty(malformed, 'webkitRelativePath', { value: 42 })
    for (const incoming of [[missing], [malformed], { length: 1 }]) {
      expect(selectFolderFiles([], incoming)).toEqual({ error: '文件夹包含无法原样保留相对路径的文件，请重新选择。' })
    }
  })

  it.each(['tags', 'acl', 'metadata'])('preserves the literal leaf %s in the selected files', (leaf) => {
    const current = [entry(new File(['old'], 'old.txt'))]
    const file = folderFile(`root/${leaf}`)
    const result = selectFolderFiles(current, [folderFile('root/valid.txt'), file])
    if (!('files' in result)) throw new Error('expected selection')
    expect(result.files.map((item) => item.name)).toEqual(['old.txt', 'root/valid.txt', `root/${leaf}`])
    expect(result.files[2].file).toBe(file)
    expect(current).toHaveLength(1)
  })

  it('leaves server key-length and destination-prefix validation to the existing upload path', () => {
    const file = folderFile(`root/${'a'.repeat(220)}.txt`)
    const result = selectFolderFiles([], [file])
    if (!('files' in result)) throw new Error('expected selection')
    expect(result.files[0].name).toBe(file.webkitRelativePath)
    expect(result.files[0].file).toBe(file)
  })
})
