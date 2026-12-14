import type { VaultObject } from '../../api/vault'

export const fileSortModes = [
  'server', 'key-asc', 'key-desc', 'size-asc', 'size-desc', 'updated-desc', 'updated-asc',
] as const

export type FileSortMode = typeof fileSortModes[number]

export function isFileSortMode(value: unknown): value is FileSortMode {
  return typeof value === 'string' && fileSortModes.some((mode) => mode === value)
}

function primaryValue(object: VaultObject, mode: FileSortMode): string | number | undefined {
  if (mode.startsWith('key-')) return object.key
  if (mode.startsWith('size-')) {
    return typeof object.size === 'number' && Number.isFinite(object.size) && object.size >= 0 ? object.size : undefined
  }
  if (typeof object.updated_at !== 'string' || !object.updated_at.length) return undefined
  const epoch = Date.parse(object.updated_at)
  return Number.isFinite(epoch) ? epoch : undefined
}

/** Sort only these loaded objects; timestamps use Date.parse millisecond precision. */
export function sortLoadedFiles(objects: readonly VaultObject[], mode: FileSortMode): VaultObject[] {
  if (mode === 'server') return [...objects]
  const direction = mode.endsWith('-desc') ? -1 : 1
  return objects.map((object, index) => ({ object, index, value: primaryValue(object, mode) }))
    .sort((left, right) => {
      if (left.value === undefined) return right.value === undefined ? left.index - right.index : 1
      if (right.value === undefined) return -1
      if (left.value === right.value) return left.index - right.index
      return (left.value < right.value ? -1 : 1) * direction
    }).map(({ object }) => object)
}
