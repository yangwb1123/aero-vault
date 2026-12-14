import { fileSortModes, isFileSortMode, type FileSortMode } from './fileSort'

const labels: Record<FileSortMode, string> = {
  server: '默认顺序',
  'key-asc': 'Key 升序',
  'key-desc': 'Key 降序',
  'size-asc': '大小：从小到大',
  'size-desc': '大小：从大到小',
  'updated-desc': '更新时间：从新到旧',
  'updated-asc': '更新时间：从旧到新',
}

export function FileSortControl({ value, disabled, onChange, hasMore }: {
  value: FileSortMode
  disabled: boolean
  onChange(mode: FileSortMode): void
  hasMore: boolean
}): React.ReactElement {
  return <div className="file-sort-controls">
    <label className="file-sort-field">
      <span>已加载文件排序</span>
      <select aria-label="已加载文件排序" value={value} disabled={disabled} onChange={(event) => {
        if (!disabled && isFileSortMode(event.target.value)) onChange(event.target.value)
      }}>
        {fileSortModes.map((mode) => <option key={mode} value={mode}>{labels[mode]}</option>)}
      </select>
    </label>
    <p className="file-sort-note">
      仅调整已加载文件的显示顺序，不加载其他页。
      {hasMore ? <strong>仍有页面未加载，此处不是全部文件的排序结果。</strong> : null}
    </p>
  </div>
}
