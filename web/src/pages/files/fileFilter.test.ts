import { describe, expect, it } from 'vitest'
import type { VaultObject } from '../../api/vault'
import { defaultFileFilter, fileFilterKinds, filterLoadedFiles, isFileFilterActive, isFileFilterKind, type FileFilter } from './fileFilter'
import type { FileKind } from './filePresentation'

function object(key: string, contentType?: string): VaultObject {
  return { key, content_type: contentType, bucket: 'default', size: 1, etag: key, backend: 'local',
    created_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:00:00Z' }
}

const keys = (objects: readonly VaultObject[]) => objects.map((item) => item.key)

describe('loaded file filter choices', () => {
  it('defaults to all loaded files and validates exactly all existing presentation categories', () => {
    expect(defaultFileFilter).toEqual({ query: '', kind: 'all' })
    expect(fileFilterKinds).toEqual(['all', 'image', 'pdf', 'document', 'sheet', 'slides', 'text', 'code', 'archive', 'audio', 'video', 'file'])
    for (const kind of fileFilterKinds) expect(isFileFilterKind(kind)).toBe(true)
    for (const kind of [null, undefined, false, 0, {}, [], '', 'ALL', 'Image', ' image', 'file ', '__proto__']) {
      expect(isFileFilterKind(kind)).toBe(false)
    }
  })

  it('returns the original readonly list for an inactive filter and supports an empty loaded list', () => {
    const input = Object.freeze([object('z'), object('a')])
    expect(filterLoadedFiles(input, defaultFileFilter)).toBe(input)
    expect(keys(input)).toEqual(['z', 'a'])
    expect(filterLoadedFiles([], { query: 'anything', kind: 'all' })).toEqual([])
    expect(filterLoadedFiles([], { query: '', kind: 'image' })).toEqual([])
  })

  it('considers exact nonempty queries and specific categories active without trimming', () => {
    expect(isFileFilterActive(defaultFileFilter)).toBe(false)
    expect(isFileFilterActive({ query: '', kind: 'all' })).toBe(false)
    expect(isFileFilterActive({ query: ' ', kind: 'all' })).toBe(true)
    expect(isFileFilterActive({ query: '\n', kind: 'all' })).toBe(true)
    expect(isFileFilterActive({ query: '%2F', kind: 'all' })).toBe(true)
    for (const kind of fileFilterKinds.filter((value) => value !== 'all')) {
      expect(isFileFilterActive({ query: '', kind })).toBe(true)
    }
  })
})

describe('literal case-insensitive complete-Key matching', () => {
  it('matches a nested parent path as well as the filename without sorting results', () => {
    const input = [object('z/PROJECT/third.txt'), object('else/first.txt'), object('project/a.txt'), object('prefixprojectmiddle/b.txt')]
    expect(keys(filterLoadedFiles(input, { query: 'pRoJeCt', kind: 'all' }))).toEqual([
      'z/PROJECT/third.txt', 'project/a.txt', 'prefixprojectmiddle/b.txt',
    ])
  })

  it.each([
    ['%2f', ['root/A%2FB.txt', 'root/a%2fb.txt']],
    ['a/b', ['root/a/b.txt']],
    ['+', ['root/a+b.txt', 'root/[a+]?.txt']],
    ['a b', ['root/a b.txt']],
    ['[a+]?.', ['root/[a+]?.txt']],
    ['.*', ['root/literal.*.txt']],
    ['?#', ['root/?#.txt']],
    [' ', ['root/a b.txt', 'root/ leading.txt', 'root/trailing.txt ']],
    [' leading', ['root/ leading.txt']],
    ['trailing.txt ', ['root/trailing.txt ']],
    ['\n', ['root/new\nline.txt']],
  ])('keeps query %j literal without trimming, decoding or regular expressions', (query, expected) => {
    const input = ['root/A%2FB.txt', 'root/a%2fb.txt', 'root/a/b.txt', 'root/a+b.txt', 'root/a b.txt',
      'root/[a+]?.txt', 'root/literal.*.txt', 'root/?#.txt', 'root/ leading.txt', 'root/trailing.txt ', 'root/new\nline.txt']
      .map((key) => object(key))
    expect(keys(filterLoadedFiles(input, { query: String(query), kind: 'all' }))).toEqual(expected)
  })

  it('does not match a percent-encoded path as a decoded slash path or a plus sign as space', () => {
    const input = [object('a%2Fb'), object('a/b'), object('a+b'), object('a b')]
    expect(keys(filterLoadedFiles(input, { query: 'a/b', kind: 'all' }))).toEqual(['a/b'])
    expect(keys(filterLoadedFiles(input, { query: 'a+b', kind: 'all' }))).toEqual(['a+b'])
    expect(keys(filterLoadedFiles(input, { query: 'a b', kind: 'all' }))).toEqual(['a b'])
  })

  it('uses locale-independent lowercasing while preserving Unicode normalization and emoji', () => {
    const input = ['I.txt', 'İ.txt', 'ı.txt', 'É.txt', 'e\u0301.txt', '资料/📦.txt'].map((key) => object(key))
    expect(keys(filterLoadedFiles(input, { query: 'i', kind: 'all' }))).toEqual(['I.txt', 'İ.txt'])
    expect(keys(filterLoadedFiles(input, { query: 'İ', kind: 'all' }))).toEqual(['İ.txt'])
    expect(keys(filterLoadedFiles(input, { query: 'ı', kind: 'all' }))).toEqual(['ı.txt'])
    expect(keys(filterLoadedFiles(input, { query: 'é', kind: 'all' }))).toEqual(['É.txt'])
    expect(keys(filterLoadedFiles(input, { query: 'e\u0301', kind: 'all' }))).toEqual(['e\u0301.txt'])
    expect(keys(filterLoadedFiles(input, { query: '资料/📦', kind: 'all' }))).toEqual(['资料/📦.txt'])
    expect(keys(filterLoadedFiles([object('Straße')], { query: 'STRASSE', kind: 'all' }))).toEqual([])
  })
})

describe('existing file presentation categories', () => {
  const categoryCases: [FileKind, string, string | undefined][] = [
    ['image', 'image-without-extension', 'IMAGE/PNG; charset=binary'],
    ['pdf', 'report.PDF', 'application/octet-stream'],
    ['document', 'letter', 'application/msword'],
    ['sheet', 'data.csv', undefined],
    ['slides', 'deck.pptx', undefined],
    ['text', 'misleading.pdf', 'text/plain'],
    ['code', 'data.json', undefined],
    ['archive', 'archive.tar.gz', undefined],
    ['audio', 'recording', 'audio/mpeg'],
    ['video', 'movie', 'video/mp4'],
    ['file', 'custom.pdf', 'application/x-custom'],
  ]

  it.each(categoryCases)('reuses the %s category for Key %s and MIME %s', (kind, key, mime) => {
    const input = categoryCases.map(([, sourceKey, sourceMime]) => object(sourceKey, sourceMime))
    expect(keys(filterLoadedFiles(input, { query: '', kind }))).toEqual([key])
    expect(filterLoadedFiles([object(key, mime)], { query: '', kind })).toHaveLength(1)
  })

  it('uses extension fallback only as defined by existing presentation logic', () => {
    const input = [object('fallback.PDF'), object('generic.pdf', 'application/octet-stream'),
      object('custom.pdf', 'application/x-custom'), object('.pdf'), object('report.pdf '), object('pdf/folderless')]
    expect(keys(filterLoadedFiles(input, { query: '', kind: 'pdf' }))).toEqual(['fallback.PDF', 'generic.pdf'])
    expect(keys(filterLoadedFiles(input, { query: '', kind: 'file' }))).toEqual(['custom.pdf', '.pdf', 'report.pdf ', 'pdf/folderless'])
  })

  it('combines the complete-Key substring and file kind with AND', () => {
    const input = [object('team/REPORT.pdf'), object('team/report.txt'), object('other/report.pdf'),
      object('team/report.zip'), object('team/misleading.txt', 'application/pdf')]
    expect(keys(filterLoadedFiles(input, { query: 'TEAM/', kind: 'pdf' }))).toEqual(['team/REPORT.pdf', 'team/misleading.txt'])
    expect(keys(filterLoadedFiles(input, { query: 'missing', kind: 'pdf' }))).toEqual([])
    expect(keys(filterLoadedFiles(input, { query: 'TEAM/', kind: 'all' }))).toEqual([
      'team/REPORT.pdf', 'team/report.txt', 'team/report.zip', 'team/misleading.txt',
    ])
  })
})

describe('filter input identity and order', () => {
  it('preserves frozen arrays, object references, duplicate rows and filter values', () => {
    const first = Object.freeze({ ...object('z/PICK.pdf'), deleted_at: '2026-11-26T01:00:00Z' })
    const second = Object.freeze(object('a/pick.pdf'))
    const ignored = Object.freeze(object('b/other.txt'))
    const input = Object.freeze([first, ignored, second, first])
    const filter: FileFilter = Object.freeze({ query: 'PICK', kind: 'pdf' })
    const result = filterLoadedFiles(input, filter)
    expect(result).toEqual([first, second, first])
    expect(result[0]).toBe(first)
    expect(result[1]).toBe(second)
    expect(result[2]).toBe(first)
    expect(input).toEqual([first, ignored, second, first])
    expect(first.deleted_at).toBe('2026-11-26T01:00:00Z')
    expect(filter).toEqual({ query: 'PICK', kind: 'pdf' })
    expect(defaultFileFilter).toEqual({ query: '', kind: 'all' })
  })
})
