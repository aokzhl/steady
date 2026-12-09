import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { CatalogPage } from '@/pages/catalog-page'
import { StatusPage } from '@/pages/status-page'
import './styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('Missing Steady application root')

createRoot(root).render(
  <StrictMode>{window.location.pathname === '/ui' ? <CatalogPage /> : <StatusPage />}</StrictMode>,
)
