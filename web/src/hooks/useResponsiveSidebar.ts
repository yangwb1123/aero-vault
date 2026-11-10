import * as React from 'react'

const compactQuery = '(max-width: 900px)'

export function useResponsiveSidebar() {
  const [compact, setCompact] = React.useState(() => window.matchMedia?.(compactQuery).matches ?? false)
  const [collapsed, setCollapsed] = React.useState(compact)
  React.useEffect(() => {
    const media = window.matchMedia?.(compactQuery)
    if (!media) return
    const update = () => {
      setCompact(media.matches)
      setCollapsed(media.matches)
    }
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return { compact, collapsed, setCollapsed }
}
