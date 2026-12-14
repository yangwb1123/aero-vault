import { presentReadError } from '../../api/errorPresentation'
import { VaultApiError, type VaultClient } from '../../api/vault'
import type { BatchResultRow } from './batchResults'

const rejectionCodes = new Map<number, ReadonlySet<string>>([
  [400, new Set(['InvalidArgument'])],
  [401, new Set(['Unauthorized'])],
  [403, new Set(['AccessDenied', 'Forbidden', 'TenantDisabled'])],
  [404, new Set(['NotFound'])],
  [409, new Set(['Conflict'])],
  [412, new Set(['PreconditionFailed'])],
  [413, new Set(['BodyTooLarge'])],
  [429, new Set(['TooManyRequests', 'RateLimitExceeded'])],
  [507, new Set(['QuotaExceeded'])],
])

function restoreErrorRow(key: string, reason: unknown): BatchResultRow {
  const refused = reason instanceof VaultApiError && rejectionCodes.get(reason.status)?.has(reason.code)
  const diagnostic = reason instanceof Error ? presentReadError(reason)?.message : undefined
  const message = refused ? '服务端报告恢复失败。' : '恢复结果尚未确认，请核对对象当前状态后再决定是否重试。'
  return { key, status: refused ? 'failed' : 'unknown', message: diagnostic ? `${message} ${diagnostic}` : message }
}

/** Restore selected keys serially; a scope change stops only unsent requests. */
export async function restoreSelection(
  client: Pick<VaultClient, 'restoreObject'>,
  keys: readonly string[],
  isCurrent: () => boolean,
): Promise<BatchResultRow[]> {
  const results: BatchResultRow[] = []
  for (const key of new Set(keys)) {
    if (!isCurrent()) break
    try {
      await client.restoreObject(key)
      results.push({ key, status: 'success' })
    } catch (reason) {
      results.push(restoreErrorRow(key, reason))
    }
  }
  return results
}
