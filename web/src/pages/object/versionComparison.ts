import type { ObjectVersion } from '../../api/objects'

export type VersionComparison = { left: ObjectVersion; right: ObjectVersion }

function hasVersionID(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export function availableComparisonVersions(versions: readonly ObjectVersion[]): ObjectVersion[] {
  const counts = new Map<string, number>()
  for (const version of versions) {
    if (hasVersionID(version.version_id)) counts.set(version.version_id, (counts.get(version.version_id) ?? 0) + 1)
  }
  return versions.filter((version) => hasVersionID(version.version_id) &&
    counts.get(version.version_id) === 1 && !version.is_delete_marker)
}

/** Preserve the selected list attributes; these snapshots do not identify a current version. */
export function makeVersionComparison(versions: readonly ObjectVersion[], leftID: string, rightID: string): VersionComparison | undefined {
  if (!hasVersionID(leftID) || !hasVersionID(rightID) || leftID === rightID) return undefined
  const available = availableComparisonVersions(versions)
  const left = available.find((version) => version.version_id === leftID)
  const right = available.find((version) => version.version_id === rightID)
  return left && right ? { left: { ...left }, right: { ...right } } : undefined
}

/** Recheck only the pair's exact IDs against current eligibility, not mutable list attributes. */
export function comparisonAvailable(versions: readonly ObjectVersion[], pair: VersionComparison | undefined): boolean {
  if (!pair) return false
  const leftID = pair.left.version_id
  const rightID = pair.right.version_id
  if (!hasVersionID(leftID) || !hasVersionID(rightID) || leftID === rightID) return false
  const eligible = new Set(availableComparisonVersions(versions).map((version) => version.version_id))
  return eligible.has(leftID) && eligible.has(rightID)
}
