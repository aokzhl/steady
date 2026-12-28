import { observer } from 'mobx-react-lite'
import { createContext, use, useEffect, useMemo, type PropsWithChildren } from 'react'
import { OpenFocus, type FocusSpace } from '../model/open-focus'
import { useSessionKeeping } from '../model/session-keeping'

const FocusContext = createContext<OpenFocus | null>(null)

/** The time tools of the open space: whoever reads them is an `observer`. */
export function useFocus() {
  const focus = use(FocusContext)
  if (focus === null) throw new Error('The session is read outside FocusProvider')
  return focus
}

/**
 * The time tools of `space` for all the screen, whatever module is open; null while there are no tasks to
 * show. Another space brings its own ones.
 */
export const FocusProvider = observer(function FocusProvider({
  space,
  children,
}: PropsWithChildren<{ space: FocusSpace | null }>) {
  const focus = useMemo(() => new OpenFocus(space), [space])
  useEffect(() => focus.start(), [focus])
  return (
    <FocusContext value={focus}>
      <SessionKeeping focus={focus} />
      {children}
    </FocusContext>
  )
})

/** Keeps the session right while the app is away. It draws nothing. */
const SessionKeeping = observer(function SessionKeeping({ focus }: { focus: OpenFocus }) {
  useSessionKeeping(focus.space?.owner ?? null, focus.isKnown ? focus.session : undefined)
  return null
})
