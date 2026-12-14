import * as React from 'react'
import { IrisButton, IrisCard, IrisSpinner } from '@iris-ui-kit/react'
import { parseObjectLastModified, type ObjectProperties } from '../../api/objectProperties'
import type { VaultClient } from '../../api/vault'
import { PageError } from '../../components/Page'
import { useResource } from '../../hooks/useResource'

interface PropertiesOwner {
  active: boolean
  pending: boolean
  controller?: AbortController
}

function useObjectProperties(client: VaultClient, objectKey: string) {
  const owner = React.useMemo<PropertiesOwner>(() => ({ active: true, pending: false }), [client, objectKey])
  const currentOwner = React.useRef(owner)
  currentOwner.current = owner
  React.useLayoutEffect(() => {
    owner.active = true
    return () => { owner.active = false; owner.controller?.abort() }
  }, [owner])
  const load = React.useCallback(async (): Promise<ObjectProperties> => {
    if (!owner.active) throw new DOMException('请求已取消', 'AbortError')
    owner.controller?.abort()
    const controller = new AbortController()
    owner.controller = controller
    owner.pending = true
    try { return await client.headObject(objectKey, controller.signal) }
    finally { if (owner.controller === controller) owner.pending = false }
  }, [client, objectKey, owner])
  const resource = useResource(load)
  const refresh = () => {
    if (!owner.active || currentOwner.current !== owner || owner.pending || resource.loading) return
    owner.pending = true
    resource.reload()
  }
  return { ...resource, refresh }
}

export function ObjectPropertiesPanel({ client, objectKey }: {
  client: VaultClient
  objectKey: string
}): React.ReactElement {
  const resource = useObjectProperties(client, objectKey)
  return <section className="object-properties" aria-label="对象属性">
    <IrisCard variant="outline" header={<div className="object-properties-heading">
      <strong>对象属性</strong>
      <IrisButton type="button" size="sm" variant="outline" disabled={resource.loading} onClick={resource.refresh}>刷新属性</IrisButton>
    </div>}>
      {resource.loading ? <div className="object-properties-loading" role="status">
        <IrisSpinner label="正在读取对象属性" /><span>正在读取对象属性…</span>
      </div> : resource.error ? <PageError error={resource.error} retry={resource.refresh} />
        : resource.data ? <PropertiesList properties={resource.data} /> : null}
    </IrisCard>
  </section>
}

function PropertiesList({ properties }: { properties: ObjectProperties }): React.ReactElement {
  return <dl className="object-properties-list">
    <div><dt>大小</dt><dd>{properties.sizeBytes === undefined ? '未提供' : `${properties.sizeBytes.toLocaleString('zh-CN')} 字节`}</dd></div>
    <div><dt>内容类型</dt><dd><code>{properties.contentType || '未提供'}</code></dd></div>
    <div><dt>最后修改</dt><dd><PropertyTime value={properties.lastModified} /></dd></div>
    <div><dt>ETag</dt><dd><code>{properties.etag || '未提供'}</code></dd></div>
    {properties.contentEncoding !== undefined ? <div><dt>内容编码</dt><dd><code>{properties.contentEncoding}</code></dd></div> : null}
    {properties.storageClass !== undefined ? <div><dt>存储类别</dt><dd><code>{properties.storageClass}</code></dd></div> : null}
  </dl>
}

function PropertyTime({ value }: { value?: string }): React.ReactElement {
  const date = parseObjectLastModified(value)
  if (!date) return <span>未提供</span>
  return <time dateTime={date.toISOString()} title={value}>{date.toLocaleString('zh-CN')}</time>
}
