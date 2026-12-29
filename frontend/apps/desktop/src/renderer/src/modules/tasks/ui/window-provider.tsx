import { useEffect, useState, type ReactNode } from 'react'
import { PlaceStore } from '@steady/stores'
import { localDay } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import { action, observable } from 'mobx'
import { SidePanelContext } from '@/modules/side-panel'
import { SpaceProvider, useSpace } from '@/modules/space'
import { onSystemResumed } from '@/shared/api'
import { windowApi } from '../commons/api/window-api'
import { OpenSpace } from '../model/open-space'
import { PlaceContext } from '../commons/model/place-context'
import { SpaceContext } from '../model/space-context'
import { WindowPlace } from '../commons/model/window-place'
import { SpaceDialogs } from './space-dialogs'

type WindowProviderProps = {
  /** The scope of the account context; null without tasks to show. */
  scope: string | null
  /** Whether the account context is still being read, so its scope is not known yet. */
  checking: boolean
  children: ReactNode
}

/**
 * Opens the task space of the account context for the window: the guest's or the account's,
 * which main chooses by `scope`, at the place the user left it. A new scope opens its own tasks
 * and place anew; nothing of the previous one stays.
 */
export const WindowProvider = ({ scope, checking, children }: WindowProviderProps) => {
  if (scope)
    return (
      <SpaceProvider key={scope} scope={scope}>
        <SpaceWindow scope={scope}>{children}</SpaceWindow>
      </SpaceProvider>
    )
  if (checking) return <PlaceContext value={null}>{children}</PlaceContext>
  return <BareWindow>{children}</BareWindow>
}

const SpaceWindow = ({ scope, children }: { scope: string; children: ReactNode }) => {
  const stores = useSpace()
  const [{ space, place }] = useState(() => {
    const space = new OpenSpace({ scope, stores, api: windowApi(scope) })
    const { place } = stores
    return {
      space,
      place: new WindowPlace({ day: stores, place, space, onResumed: onSystemResumed }),
    }
  })
  useEffect(() => {
    const stops = [place.start(), space.start()]
    return () => stops.reverse().forEach((stop) => stop())
  }, [place, space])
  return (
    <PlaceContext value={place}>
      <SpaceContext value={space}>
        <SidePanelContext value={space.panel}>
          {children}
          <SpaceDialogs space={space} />
        </SidePanelContext>
      </SpaceContext>
    </PlaceContext>
  )
}

/** The window without a space, as when the account cannot be read: a place it does not keep. */
const BareWindow = ({ children }: { children: ReactNode }) => {
  const [place] = useState(() => {
    const day = observable({
      today: localDay(new Date()),
      setToday: action((today: string) => {
        day.today = today
      }),
    })
    const api = { readViewState: async () => firstView, saveViewState: async () => {} }
    return new WindowPlace({
      ...{ day, place: new PlaceStore(api, firstView), onResumed: onSystemResumed },
    })
  })
  useEffect(() => place.start(), [place])
  return <PlaceContext value={place}>{children}</PlaceContext>
}
