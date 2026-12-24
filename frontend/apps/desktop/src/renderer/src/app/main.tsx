import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { currentAccount } from '@/modules/account'
import { flushRevocations } from '@/shared/api'
import { followInput } from '@/shared/lib/motion'
import { router } from './router'
import { followSystemTheme } from './theme'
import './styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('Missing Steady application root')
const queryClient = new QueryClient()

followSystemTheme()
followInput()
void currentAccount.refresh()
window.addEventListener('online', () => {
  // The main process schedules another attempt if sso is still unreachable.
  void flushRevocations().catch(() => {})
  void currentAccount.refresh()
})

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
