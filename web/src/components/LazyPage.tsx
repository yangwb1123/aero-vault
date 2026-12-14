import * as React from 'react'
import { IrisAlert, IrisButton, IrisCard, IrisSpinner } from '@iris-ui-kit/react'

// Reuse React.lazy's accepted component bound; retain each concrete component's
// props through ComponentProps below instead of replacing page props with any.
type PageComponent = Awaited<ReturnType<Parameters<typeof React.lazy>[0]>>['default']
type PageLoader<Component extends PageComponent> = () => Promise<{ default: Component }>

/** Only a rejected module loader receives this private marker. */
class PageImportFailure extends Error {
  constructor(cause: unknown) {
    super('page module loading failed', { cause })
    this.name = 'PageImportFailure'
  }
}

interface ImportBoundaryProps {
  children: React.ReactNode
  retry(): void
}

class ImportBoundary extends React.Component<ImportBoundaryProps, { failed: boolean; error?: unknown }> {
  state: { failed: boolean; error?: unknown } = { failed: false }

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error }
  }

  render(): React.ReactNode {
    if (!this.state.failed) return this.props.children
    if (!(this.state.error instanceof PageImportFailure)) throw this.state.error
    return <IrisAlert tone="danger" title="页面加载失败">
      <div className="alert-actions">
        <span>页面资源暂时无法加载，请重试。</span>
        <IrisButton size="sm" variant="outline" onClick={this.props.retry}>重试加载</IrisButton>
      </div>
    </IrisAlert>
  }
}

function loadingPage(): React.ReactElement {
  return <IrisCard variant="outline">
    <div className="page-loading" role="status" aria-live="polite">
      <IrisSpinner label="正在加载页面" />
      <span>正在加载页面…</span>
    </div>
  </IrisCard>
}

function pageAttempt<Component extends PageComponent>(loader: PageLoader<Component>, generation: number) {
  const Page = React.lazy(() => loader().catch((cause: unknown) => { throw new PageImportFailure(cause) }))
  return { generation, Page }
}

/** Each mounted page owns its import state; retries never reload the document. */
export function createLazyPage<Component extends PageComponent>(loader: PageLoader<Component>): React.FunctionComponent<React.ComponentProps<Component>> {
  return function LazyPage(props: React.ComponentProps<Component>): React.ReactElement {
    const [attempt, setAttempt] = React.useState(() => pageAttempt(loader, 0))
    const retry = () => setAttempt((previous) => pageAttempt(loader, previous.generation + 1))
    return <ImportBoundary key={attempt.generation} retry={retry}>
      <React.Suspense fallback={loadingPage()}>
        {React.createElement(attempt.Page, props as React.ComponentPropsWithRef<Component> & React.Attributes)}
      </React.Suspense>
    </ImportBoundary>
  }
}
