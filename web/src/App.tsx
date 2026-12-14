import { IrisProvider } from '@iris-ui-kit/react'
import { localeZhPlugin } from '@iris-ui-kit/plugin-locale-zh/core'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { loadWebConfig, type WebConfig } from './config'
import { LoginPage } from './pages/LoginPage'
import { createLazyPage } from './components/LazyPage'
import { vaultSkin } from './skin'
import { useHashRoute } from './router'

const Shell = createLazyPage(() => import('./Shell').then((module) => ({ default: module.Shell })))
const ShareRecipientPage = createLazyPage(() => import('./pages/share/ShareRecipientPage')
  .then((module) => ({ default: module.ShareRecipientPage })))

function AuthGate({ config }: { config: WebConfig }): React.ReactElement {
  const auth = useAuth()
  return auth.status === 'authenticated' ? <Shell config={config} /> : <LoginPage config={config} />
}

export function App(): React.ReactElement {
  const config = loadWebConfig()
  const [route] = useHashRoute('overview')
  const isShare = route === 'share' || route.startsWith('share/') || window.location.hash.startsWith('#/share/')
  return (
    <IrisProvider skin={vaultSkin} plugins={[localeZhPlugin]} locale="zh-CN">
      {isShare ? <ShareRecipientPage key={route} token={route.startsWith('share/') ? route.slice('share/'.length) : ''} /> : <AuthProvider config={config}>
        <AuthGate config={config} />
      </AuthProvider>}
    </IrisProvider>
  )
}
