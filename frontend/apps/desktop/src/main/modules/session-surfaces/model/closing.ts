/**
 * What the red button, ⌘W or ⌘Q do with the window: only quitting closes it, and asks first about input that could
 * not be saved. A hidden one keeps its page with everything typed in it, and the session goes on.
 */
export function closing({
  quitting,
  unsaved,
  leaving,
}: {
  quitting: boolean
  unsaved: boolean
  /** The user chose to leave what is not saved behind. */
  leaving: boolean
}): 'hide' | 'ask' | 'close' {
  if (!quitting) return 'hide'
  return unsaved && !leaving ? 'ask' : 'close'
}
