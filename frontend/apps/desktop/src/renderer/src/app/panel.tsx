import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { PanelPage } from '@/pages/panel-page'
import { followInput } from '@/shared/lib/motion'
import { followSystemTheme } from './theme'
import './styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('Missing Steady panel root')
followSystemTheme()
followInput()
// Only the panel itself is seen of its window.
document.documentElement.classList.add('panel-window')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <PanelPage />
    </QueryClientProvider>
  </StrictMode>,
)
