import { SpaceStore } from '@steady/stores'
import { createContext, use, useEffect, useState, type PropsWithChildren } from 'react'
import { currentDay } from '@/shared/lib/today'
import { steadyNow } from '@/shared/lib/steady-clock'
import { useSavedNames, type NamePlace } from '@/shared/lib/typed-name'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'
import { spaceApi } from '../api/space-api'

/** The stores of a space on the phone. */
export type PhoneStore = SpaceStore<NamePlace>

/** What the user loses by leaving the space with a name that could not be saved. */
const lostNames = {
  project: 'Название проекта не сохранено. Если сменить аккаунт, оно пропадёт.',
  label: 'Название метки не сохранено. Если сменить аккаунт, оно пропадёт.',
}

const SpaceContext = createContext<PhoneStore | null>(null)

/**
 * The stores of the space of `owner` for everything under it; give another owner another `key`: nothing of
 * the previous one goes over. The value never changes, so nobody is drawn anew for it: what reads a store
 * is an `observer` and follows the fields it reads.
 */
export const SpaceProvider = ({ owner, children }: PropsWithChildren<{ owner: string }>) => {
  const [space] = useState(
    () =>
      new SpaceStore<NamePlace>(spaceApi(owner), {
        hold: (save, of) => holdUnsavedInput({ save, loss: lostNames[of] }),
        projectGone: 'Проект удалён на другом устройстве.',
        today: currentDay(),
        monotonic: steadyNow,
        // Another module leaves the list where it was scrolled to.
        keepsList: true,
      }),
  )
  useEffect(() => () => space.end(), [space])
  useSavedNames(space.projects.names)
  useSavedNames(space.labels.names)
  return <SpaceContext value={space}>{children}</SpaceContext>
}

export const useSpace = () => {
  const space = use(SpaceContext)
  if (space === null) throw new Error('The stores are read outside SpaceProvider')
  return space
}

export const useProjects = () => useSpace().projects
export const useLabels = () => useSpace().labels
