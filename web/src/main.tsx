import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './style.css'
import './object.css'
import './operations.css'
import './buckets.css'
import './files.css'
import './activity.css'
import './agent.css'
import './workbench.css'
import './upload.css'
import './overview.css'
import './share.css'
import './find.css'
import './metadata.css'
import './batch.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
