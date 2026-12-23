import { createContext, use, type PropsWithChildren } from 'react'
import { useSession, type ShownSession } from '../model/session'

type Focus = {
  /** Whose space the session is in; null while there is none. */
  owner: string | null
  /** The only session of the space, also a paused one. */
  session: ShownSession | null
  /** Opens the details of the task of a session, by its occurrence. */
  openTask: (occurrence: string) => void
}

const FocusContext = createContext<Focus | null>(null)

/** The session of the open space. Only what reads it draws anew as the session changes. */
export function useFocus() {
  const focus = use(FocusContext)
  if (focus === null) throw new Error('The session is read outside FocusProvider')
  return focus
}

/**
 * Follows the session in the space of `owner` for all the screen, whatever module is open: inside one
 * it would stop with the module. `opening` counts the openings of the file.
 */
export function FocusProvider({
  owner,
  opening,
  onOpenTask,
  children,
}: PropsWithChildren<{
  owner: string | null
  opening: number
  onOpenTask: (occurrence: string) => void
}>) {
  const session = useSession(owner, opening)
  return <FocusContext value={{ owner, session, openTask: onOpenTask }}>{children}</FocusContext>
}
