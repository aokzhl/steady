import { useEffect, useRef } from 'react'
import { isCommandKey } from './command-key'

/** An open dialog or menu, which keeps the keyboard to itself. */
const layer = ':is([role=dialog], [role=menu])[data-state=open]'

/** Whether a dialog or a menu is open over the window. */
export const hasOpenLayer = () => document.querySelector(layer) !== null

/**
 * Calls `run` for ⌘ with `letter` anywhere in the window but over an open dialog or menu, and with
 * `inNotes` false but in formatted text the user is typing.
 */
export function useCommandKey(
  letter: string,
  run: () => void,
  { inNotes = true }: { inNotes?: boolean } = {},
) {
  const latest = useRef(run)
  useEffect(() => {
    latest.current = run
  })
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (!isCommandKey(event, letter) || event.defaultPrevented) return
      const { activeElement: focused } = document
      if (!inNotes && focused instanceof HTMLElement && focused.isContentEditable) return
      event.preventDefault()
      if (!document.querySelector(layer)) latest.current()
    }
    window.addEventListener('keydown', pressed)
    return () => window.removeEventListener('keydown', pressed)
  }, [letter, inNotes])
}
