import * as React from 'react'
import { IrisButton, IrisInput } from '@iris-ui-kit/react'
import { defaultFileFilter, fileFilterKinds, isFileFilterActive, isFileFilterKind, type FileFilter } from './fileFilter'

const labels: Record<FileFilter['kind'], string> = {
  all: '全部类型', image: '图片', pdf: 'PDF', document: '文档', sheet: '表格', slides: '演示文稿',
  text: '文本', code: '代码', archive: '压缩归档', audio: '音频', video: '视频', file: '其他文件',
}

export function FileFilterControl({ value, disabled, onChange, hasMore }: {
  value: FileFilter
  disabled: boolean
  onChange(filter: FileFilter): void
  hasMore: boolean
}): React.ReactElement {
  const queryID = React.useId()
  const kindID = React.useId()
  const active = isFileFilterActive(value)
  return <div className="file-filter-controls">
    <div className="file-filter-tools">
      <div className="file-filter-field">
        <label htmlFor={queryID}>筛选已加载文件</label>
        <IrisInput id={queryID} type="search" aria-label="筛选已加载文件" placeholder="输入 Key 中的文字"
          value={value.query} disabled={disabled} onChange={(event) => {
            if (!disabled) onChange({ ...value, query: event.target.value })
          }} />
      </div>
      <label className="file-filter-kind" htmlFor={kindID}>
        <span>文件类型</span>
        <select id={kindID} aria-label="筛选文件类型" value={value.kind} disabled={disabled} onChange={(event) => {
          if (!disabled && isFileFilterKind(event.target.value)) onChange({ ...value, kind: event.target.value })
        }}>
          {fileFilterKinds.map((kind) => <option key={kind} value={kind}>{labels[kind]}</option>)}
        </select>
      </label>
      {active ? <IrisButton type="button" variant="outline" className="file-filter-reset" disabled={disabled}
        onClick={() => { if (!disabled) onChange({ ...defaultFileFilter }) }}>清除筛选</IrisButton> : null}
    </div>
    <p className="file-filter-note">在完整 Key 中查找文字（不区分大小写），并按类型筛选已加载文件；不加载其他页。
      {hasMore ? <strong>仍有页面未加载，请手动加载后继续筛选；当前结果不代表全部文件。</strong> : null}
    </p>
  </div>
}
