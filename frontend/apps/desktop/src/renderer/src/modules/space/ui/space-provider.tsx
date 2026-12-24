import { createContext, use, useEffect, useState, type ReactNode } from 'react'
import { SpaceStore } from '@steady/stores'
import { localDay } from '@steady/task-sync/task-list'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'
import { spaceApi } from '../api/space-api'

/** Where the user types a name: in the sidebar, or in the heading of the list of the project. */
export type NamePlace = 'sidebar' | 'heading'

const SpaceContext = createContext<SpaceStore<NamePlace> | null>(null)

type SpaceProviderProps = {
  /** The scope of the account context. Give another one another `key`: nothing of it goes over. */
  scope: string
  children: ReactNode
}

/**
 * The stores of the guest or the account for everything under it. The value never changes, so nobody
 * draws anew for it: what reads a store is an `observer` and follows the fields it reads.
 */
export const SpaceProvider = ({ scope, children }: SpaceProviderProps) => {
  const [space] = useState(
    () =>
      new SpaceStore<NamePlace>(spaceApi(scope), {
        hold: holdUnsavedInput,
        projectGone: 'Проекта больше нет.',
        today: localDay(new Date()),
        monotonic: () => performance.now(),
      }),
  )
  useEffect(() => () => space.end(), [space])
  return <SpaceContext value={space}>{children}</SpaceContext>
}

export const useSpace = () => {
  const space = use(SpaceContext)
  if (space === null) throw new Error('The stores are read outside SpaceProvider')
  return space
}

export const useProjects = () => useSpace().projects
export const useLabels = () => useSpace().labels
