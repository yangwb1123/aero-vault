import { SSEDecoder, type SSEFrame } from './sse'
import type {
  ACLEntry,
  CreatedShare,
  CreateShareInput,
  Department,
  DepartmentDetail,
  DepartmentRole,
  PublicAsset,
  PublishedAsset,
  PutACLInput,
  ResourceKind,
  Share,
} from './access'
import type { LegalHold, ObjectPreview, ObjectVersion, PresignedLink } from './objects'
import { readObjectPreview } from './objectPreview'
import { readObjectProperties, type ObjectProperties } from './objectProperties'
import { objectReadPath } from './objectReadPath'
import {
  normalizeWebhookFailure,
  type AdminJobsResponse,
  type AdminJobStatus,
  type AdminTenant,
  type AdminWebhookFailure,
} from './admin'
import type { BucketConfig, BucketLifecycleInput, BucketStats } from './buckets'
import { BucketSecurityClient } from './bucketSecurity'
import { folderListingPath, type BatchDeleteResult, type BatchTagResult, type FileListView, type FolderListing } from './files'
import { normalizeAgentResponse, type AgentResponse } from './agent'
import { VaultApiError, VaultTransport } from './transport'

export { VaultApiError } from './transport'

export type SearchMode = 'vector' | 'bm25' | 'hybrid'

export interface SearchHit {
  score: number
  chunk: string
  chunk_id: number
  object_id: number
  bucket: string
  object_key: string
  seq: number
  embed_model: string
}

export interface ChatResponse {
  answer: string
  model: string
  citations: SearchHit[]
}

export interface LineageEntry {
  usage_id: number
  caller: string
  query?: string
  chunk_ids: number[]
  object_ids: number[]
  request_id?: string
  created_at: string
  model?: string
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  latency_ms?: number
  cost_micros?: number
}

export interface LineageResponse {
  object_id: number
  entries: LineageEntry[]
}

export interface VaultSession {
  authenticated: boolean
  subject_id?: string
  tenant_id: string
  principal_kind: string
  roles: string[]
  groups: string[]
  scopes: string[]
}

export interface VaultUsage {
  tenant: string
  used_bytes: number
  used_objects: number
  max_bytes: number
  max_objects: number
  updated_at: string
}

export interface VaultObject {
  bucket: string
  key: string
  size: number
  etag: string
  content_type?: string
  backend: string
  storage_class?: string
  created_at: string
  updated_at: string
}

export interface FilePage {
  objects: VaultObject[]
  next_marker?: string
  has_more: boolean
}

const encodeKey = (key: string): string => key.split('/').map(encodeURIComponent).join('/')

export class VaultClient extends VaultTransport {
  readonly bucketSecurity = new BucketSecurityClient(this.base, this.token, this.fetcher)

  getSession(): Promise<VaultSession> {
    return this.json<VaultSession>('/session')
  }

  getUsage(): Promise<VaultUsage> {
    return this.json<VaultUsage>('/usage')
  }

  async listBuckets(): Promise<string[]> {
    const result = await this.json<{ buckets?: string[] }>('/buckets')
    return result.buckets ?? []
  }

  async createBucket(bucket: string): Promise<void> {
    await this.json(`/buckets/${encodeURIComponent(bucket)}`, { method: 'PUT' })
  }

  async deleteBucket(bucket: string): Promise<void> {
    await this.request(`/buckets/${encodeURIComponent(bucket)}`, { method: 'DELETE' })
  }

  getBucketConfig(bucket: string): Promise<BucketConfig> {
    return this.json<BucketConfig>(`/buckets/${encodeURIComponent(bucket)}/config`)
  }

  getBucketStats(bucket: string): Promise<BucketStats> {
    return this.json<BucketStats>(`/buckets/${encodeURIComponent(bucket)}/stats`)
  }

  async setBucketVersioning(bucket: string, enabled: boolean): Promise<void> {
    await this.putBucketJSON(bucket, 'versioning', { enabled })
  }

  async setBucketObjectLock(bucket: string, seconds: number): Promise<void> {
    await this.putBucketJSON(bucket, 'object-lock', { seconds })
  }

  async setBucketLifecycle(bucket: string, input: BucketLifecycleInput): Promise<void> {
    await this.putBucketJSON(bucket, 'lifecycle', input)
  }

  listFiles(prefix = '', deleted = false, marker = '', view: FileListView = 'all'): Promise<FilePage> {
    const query = new URLSearchParams({ limit: '200', ...(marker ? { marker } : {}), ...(view === 'mine' ? { view } : {}) })
    if (prefix) query.set('prefix', prefix)
    if (deleted) query.set('deleted', 'true')
    return this.json<FilePage>(`/files?${query}`)
  }

  async upload(key: string, file: File, idempotencyKey?: string, signal?: AbortSignal): Promise<void> {
    const headers = {
      'Content-Type': file.type || 'application/octet-stream',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    }
    await this.request(`/file-content/${encodeKey(key)}`, { method: 'PUT', headers, body: file, signal })
  }

  async deleteFile(key: string): Promise<void> {
    await this.request(`/file-content/${encodeKey(key)}`, { method: 'DELETE' })
  }

  listFolder(path = '', view: FileListView = 'all', marker = ''): Promise<FolderListing> {
    return this.json<FolderListing>(folderListingPath(path, view, marker))
  }

  async createFolder(path: string): Promise<void> {
    await this.json(`/folders/${encodeKey(path)}`, { method: 'POST' })
  }

  async deleteFolder(path: string): Promise<void> {
    const result = await this.json<{ deleted: number; failed: number }>(`/folders/${encodeKey(path)}`, { method: 'DELETE' })
    if (result.failed > 0) {
      throw new VaultApiError(409, 'PartialFailure', `目录中有 ${result.failed} 个对象未能删除`)
    }
  }

  async batchDeleteFiles(keys: string[]): Promise<BatchDeleteResult[]> {
    const result = await this.postBatch<BatchDeleteResult>('delete', { keys })
    return result.results
  }

  async batchTagFiles(keys: string[], tags: Record<string, string>): Promise<BatchTagResult[]> {
    const result = await this.postBatch<BatchTagResult>('tag', { keys, tags })
    return result.results
  }

  async download(key: string, signal?: AbortSignal): Promise<Blob> {
    const response = await this.request(objectReadPath(key, 'content'), { signal })
    return response.blob()
  }

  headObject(key: string, signal?: AbortSignal): Promise<ObjectProperties> { return readObjectProperties(this.request.bind(this), key, signal) }
  previewObject(key: string, signal?: AbortSignal): Promise<ObjectPreview> {
    return readObjectPreview(this.request.bind(this), key, undefined, signal)
  }

  previewVersion(key: string, versionID: string, signal?: AbortSignal): Promise<ObjectPreview> {
    return readObjectPreview(this.request.bind(this), key, versionID, signal)
  }

  async getTags(key: string): Promise<Record<string, string>> {
    const result = await this.json<{ tags?: Record<string, string> }>(`/files/${encodeKey(key)}/tags`)
    return result.tags ?? {}
  }

  async putTags(key: string, tags: Record<string, string>): Promise<void> {
    await this.json(`/files/${encodeKey(key)}/tags`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(tags),
    })
  }

  getMetadata(key: string): Promise<Record<string, string>> {
    return this.json<Record<string, string>>(`/files/${encodeKey(key)}/metadata`)
  }

  async putMetadata(key: string, metadata: Record<string, string>): Promise<void> {
    await this.json(`/files/${encodeKey(key)}/metadata`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(metadata),
    })
  }

  async listVersions(key: string): Promise<ObjectVersion[]> {
    const result = await this.json<{ versions?: ObjectVersion[] }>(`/files/${encodeKey(key)}/versions`)
    return result.versions ?? []
  }

  async downloadVersion(key: string, versionID: string, signal?: AbortSignal): Promise<Blob> {
    if (!versionID) throw new Error('历史下载必须指定 Version ID')
    const response = await this.request(objectReadPath(key, 'content', versionID), { signal })
    return response.blob()
  }

  async restoreObject(key: string): Promise<void> {
    const response = await this.request(`/files/${encodeKey(key)}/restore`, { method: 'POST' })
    const unconfirmed = '恢复响应未确认，请先核对对象当前状态。'
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new Error(unconfirmed)
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      !('status' in payload) || payload.status !== 'restored') throw new Error(unconfirmed)
  }

  presignObject(key: string, operation: 'get' | 'put', expires: number): Promise<PresignedLink> {
    const query = new URLSearchParams({ op: operation, expires: String(expires) })
    return this.json<PresignedLink>(`/files/${encodeKey(key)}/presign?${query}`, { method: 'POST' })
  }

  async getLegalHold(key: string, versionID = ''): Promise<LegalHold | undefined> {
    const query = new URLSearchParams({ key })
    if (versionID) query.set('versionId', versionID)
    try {
      return await this.json<LegalHold>(`/legal-hold?${query}`)
    } catch (reason) {
      if (reason instanceof VaultApiError && reason.status === 404) return undefined
      throw reason
    }
  }

  async putLegalHold(key: string, reason: string, versionID = ''): Promise<void> {
    await this.json('/legal-hold', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, reason, ...(versionID ? { version_id: versionID } : {}) }),
    })
  }

  async removeLegalHold(key: string, versionID = ''): Promise<void> {
    const query = new URLSearchParams({ key })
    if (versionID) query.set('versionId', versionID)
    await this.request(`/legal-hold?${query}`, { method: 'DELETE' })
  }

  async createShare(input: CreateShareInput): Promise<CreatedShare> {
    return this.json<CreatedShare>('/shares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  }

  async listShares(bucket: string, key: string): Promise<Share[]> {
    const query = new URLSearchParams({ bucket, key })
    const result = await this.json<{ shares?: Share[] }>(`/shares?${query}`)
    return result.shares ?? []
  }

  async revokeShare(id: string): Promise<void> {
    await this.request(`/shares/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  async publishAsset(bucket: string, key: string, slug: string): Promise<PublishedAsset> {
    return this.json<PublishedAsset>('/assets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket, key, slug, cache_control: 'public, max-age=86400' }),
    })
  }

  async listAssets(): Promise<PublicAsset[]> {
    const result = await this.json<{ assets?: PublicAsset[] }>('/assets')
    return result.assets ?? []
  }

  async unpublishAsset(slug: string): Promise<void> {
    await this.request(`/assets/${encodeKey(slug)}`, { method: 'DELETE' })
  }

  async listACL(bucket: string, key: string, kind: ResourceKind): Promise<ACLEntry[]> {
    const query = new URLSearchParams({ bucket, key, kind })
    const result = await this.json<{ entries?: ACLEntry[] }>(`/access/acl?${query}`)
    return result.entries ?? []
  }

  async putACL(input: PutACLInput): Promise<ACLEntry[]> {
    const result = await this.json<{ entries?: ACLEntry[] }>('/access/acl', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    return result.entries ?? []
  }

  async deleteACL(id: string): Promise<void> {
    await this.request(`/access/acl/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  async exportArchive(bucket: string, prefix: string): Promise<Response> {
    const query = new URLSearchParams({ bucket, prefix })
    const response = await this.request(`/exports/archive?${query}`, {
      headers: { Accept: 'application/gzip' },
    })
    return response
  }

  async listDepartments(): Promise<Department[]> {
    const result = await this.json<{ departments?: Department[] }>('/admin/departments')
    return result.departments ?? []
  }

  createDepartment(name: string, parentId = ''): Promise<Department> {
    return this.json<Department>('/admin/departments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parent_id: parentId }),
    })
  }

  getDepartment(id: string): Promise<DepartmentDetail> {
    return this.json<DepartmentDetail>(`/admin/departments/${encodeURIComponent(id)}`)
  }

  async deleteDepartment(id: string): Promise<void> {
    await this.request(`/admin/departments/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  async putDepartmentMember(id: string, subject: string, role: DepartmentRole): Promise<void> {
    await this.json(`/admin/departments/${encodeURIComponent(id)}/members/${encodeURIComponent(subject)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    })
  }

  async deleteDepartmentMember(id: string, subject: string): Promise<void> {
    await this.request(`/admin/departments/${encodeURIComponent(id)}/members/${encodeURIComponent(subject)}`, {
      method: 'DELETE',
    })
  }

  listAdminJobs(status: AdminJobStatus | '' = '', type = ''): Promise<AdminJobsResponse> {
    const query = new URLSearchParams({ limit: '100' })
    if (status) query.set('status', status)
    if (type.trim()) query.set('type', type.trim())
    return this.json<AdminJobsResponse>(`/admin/jobs?${query}`)
  }

  async retryAdminJob(id: number): Promise<void> {
    await this.json(`/admin/jobs/${encodeURIComponent(id)}/retry`, { method: 'POST' })
  }

  async listAdminTenants(): Promise<AdminTenant[]> {
    const result = await this.json<{ tenants?: AdminTenant[] }>('/admin/tenants')
    return result.tenants ?? []
  }

  async listAdminWebhookFailures(): Promise<AdminWebhookFailure[]> {
    const result = await this.json<{ failures?: unknown[] }>('/admin/webhook-failures?limit=100')
    return (result.failures ?? []).map(normalizeWebhookFailure)
  }

  async search(query: string, mode: SearchMode): Promise<SearchHit[]> {
    const result = await this.json<{ hits?: SearchHit[] }>('/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, mode, k: 8 }),
    })
    return result.hits ?? []
  }

  async runAgent(query: string, signal?: AbortSignal): Promise<AgentResponse> {
    const result = await this.json<Parameters<typeof normalizeAgentResponse>[0]>('/agent', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }), signal,
    })
    return normalizeAgentResponse(result)
  }

  getLineage(objectId: number): Promise<LineageResponse> {
    return this.json<LineageResponse>(`/lineage/objects/${encodeURIComponent(objectId)}?limit=100`)
  }

  openEventStream(lastEventID: number, signal?: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'text/event-stream' }
    if (lastEventID > 0) headers['Last-Event-ID'] = String(lastEventID)
    return this.request('/events/stream', { headers, signal })
  }

  async streamChat(
    query: string,
    mode: SearchMode,
    onToken: (token: string) => void,
    signal?: AbortSignal,
  ): Promise<ChatResponse> {
    const response = await this.request('/chat/stream', {
      method: 'POST',
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, mode, k: 5 }),
      signal,
    })
    if (!response.body) throw new VaultApiError(502, 'StreamError', 'Chat 响应没有数据流')
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    const frames = new SSEDecoder()
    let completed: ChatResponse | undefined // intentional sequential reads preserve SSE frame ordering.
    for (;;) {
      const part = await reader.read()
      const text = decoder.decode(part.value, { stream: !part.done })
      for (const frame of frames.push(text, part.done)) {
        completed = handleChatFrame(frame, onToken) ?? completed
      }
      if (part.done) break
    }
    if (!completed) throw new VaultApiError(502, 'StreamError', 'Chat 数据流未返回完成事件')
    return completed
  }

  private async putBucketJSON(bucket: string, setting: string, body: unknown): Promise<void> {
    await this.json(`/buckets/${encodeURIComponent(bucket)}/${setting}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  private postBatch<T>(operation: string, body: unknown): Promise<{ results: T[] }> {
    return this.json<{ results: T[] }>(`/batch/${operation}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

}

function handleChatFrame(frame: SSEFrame, onToken: (token: string) => void): ChatResponse | undefined {
  if (frame.event === 'token') {
    const token = JSON.parse(frame.data) as unknown
    onToken(typeof token === 'string' ? token : String(token))
    return undefined
  }
  if (frame.event === 'error') {
    const error = JSON.parse(frame.data) as { code?: string; message?: string }
    throw new VaultApiError(200, error.code ?? 'StreamError', error.message ?? 'Chat 流处理失败')
  }
  if (frame.event === 'done') {
    const result = JSON.parse(frame.data) as Partial<ChatResponse>
    return {
      answer: result.answer ?? '',
      model: result.model ?? '',
      citations: result.citations ?? [],
    }
  }
  return undefined
}
