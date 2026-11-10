import * as React from 'react'
import { registerNavigationGuard, type EditNavigationState } from '../navigationGuard'

export function useEditNavigationGuard(state: EditNavigationState): void {
  const current = React.useRef(state)
  current.current = state
  const active = state.dirty || state.pending
  React.useLayoutEffect(() => {
    if (active) return registerNavigationGuard(() => current.current)
  }, [active])
}
