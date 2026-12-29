import { createContext, use } from 'react'
import type { SidePanel } from './side-panel'

/** The panel of the open space, which never changes while it is open; null without a space. */
export const SidePanelContext = createContext<SidePanel | null>(null)

export const useSidePanel = () => use(SidePanelContext)
