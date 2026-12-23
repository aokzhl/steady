import type { PomodoroSettings } from '@steady/task-sync'
import { createContext, use, useCallback, useState, type PropsWithChildren } from 'react'
import { usePomodoroSettings } from '../model/pomodoro-settings'
import { useSession, type ShownSession } from '../model/session'
import { useSessionKeeping } from '../model/session-keeping'

/** Where «Фокус» over the whole screen stands, and for which session; `next` is the one being started. */
type Full = { place: string; session: string }

/** The place of the full screen over the modules. */
export const overModules = 'modules'
const next = 'next'

type Focus = {
  /** Whose space the session is in; null while there is none. */
  owner: string | null
  /** Counts the openings of its file; what is watched there is watched anew with each. */
  opening: number
  /** The only session of the space, also a paused one. */
  session: ShownSession | null
  /** Whether it is known if there is a session. */
  known: boolean
  /** What the next pomodoro goes by; null until it is read. */
  settings: PomodoroSettings | null
  /** The settings cannot be read. */
  settingsFailed: boolean
  /** Opens the details of the task of a session, by its occurrence. */
  openTask: (occurrence: string) => void
  /** Opens «Фокус»: the pomodoro of a task over the whole screen, any other session in the module. */
  openFocus: () => void
  /** Whose «Настроить помодоро…» is open, by the occurrence, and at which place; see `LaunchSheet`. */
  configuring: { place: string; occurrence: string } | null
  configure: (place: string, occurrence: string) => void
  closeConfigure: () => void
  /** See `FullFocus`. */
  full: Full | null
  /** Shows the pomodoro that is being started for a task over the whole screen, at `place`. */
  openFull: (place: string) => void
  closeFull: () => void
}

const FocusContext = createContext<Focus | null>(null)

/** The session of the open space. Only what reads it draws anew as the session changes. */
export function useFocus() {
  const focus = use(FocusContext)
  if (focus === null) throw new Error('The session is read outside FocusProvider')
  return focus
}

/** Whether a session is the pomodoro of a task, which has «Фокус» over the whole screen. */
export const isOfTask = (session: ShownSession | null): session is ShownSession =>
  session?.tool === 'pomodoro' && session.owner !== null

/**
 * Follows the session in the space of `owner` for all the screen, whatever module is open: inside one
 * it would stop with the module. `opening` counts the openings of the file.
 */
export function FocusProvider({
  owner,
  opening,
  onOpenTask,
  onOpenModule,
  children,
}: PropsWithChildren<{
  owner: string | null
  opening: number
  onOpenTask: (occurrence: string) => void
  /** Shows the module «Фокус». */
  onOpenModule: () => void
}>) {
  const read = useSession(owner, opening)
  const session = read ?? null
  const { settings, failed } = usePomodoroSettings(owner, opening)
  useSessionKeeping(owner, read)
  const [full, setFull] = useState<Full | null>(null)
  const [configuring, setConfiguring] = useState<Focus['configuring']>(null)
  const closeConfigure = useCallback(() => setConfiguring(null), [])
  if (full?.session === next && isOfTask(session)) setFull({ ...full, session: session.id })
  return (
    <FocusContext
      value={{
        owner,
        opening,
        session,
        known: owner !== null && read !== undefined,
        settings,
        settingsFailed: failed,
        configuring,
        configure: (place, occurrence) => setConfiguring({ place, occurrence }),
        closeConfigure,
        openTask: onOpenTask,
        openFocus() {
          if (isOfTask(session)) setFull({ place: overModules, session: session.id })
          else onOpenModule()
        },
        full,
        openFull: (place) => setFull({ place, session: next }),
        closeFull: () => setFull(null),
      }}
    >
      {children}
    </FocusContext>
  )
}
