import type { VaultObject } from '../../api/vault'
import { describeFileType, type FileKind } from './filePresentation'

export interface FileFilter {
  query: string
  kind: FileKind | 'all'
}

export const fileFilterKinds = [
  'all', 'image', 'pdf', 'document', 'sheet', 'slides', 'text', 'code', 'archive', 'audio', 'video', 'file',
] as const satisfies readonly FileFilter['kind'][]

export const defaultFileFilter: FileFilter = Object.freeze({ query: '', kind: 'all' })

export function isFileFilterKind(value: unknown): value is FileFilter['kind'] {
  return typeof value === 'string' && fileFilterKinds.some((kind) => kind === value)
}

export function isFileFilterActive(filter: FileFilter): boolean {
  return filter.query !== '' || filter.kind !== 'all'
}

/** Narrow only the supplied loaded objects, keeping their exact identities and order. */
export function filterLoadedFiles(objects: readonly VaultObject[], filter: FileFilter): readonly VaultObject[] {
  if (!isFileFilterActive(filter)) return objects
  const query = filter.query.toLowerCase()
  return objects.filter((object) =>
    (!query || object.key.toLowerCase().includes(query)) &&
    (filter.kind === 'all' || describeFileType(object.content_type, object.key).kind === filter.kind))
}
