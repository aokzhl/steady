type Pressed = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>

/**
 * Whether the keys are ⌘ with `letter`, a Latin one. A layout without Latin letters, such as the
 * Russian one, gives its own letter («т» for N), so there the place of the key decides.
 */
export function isCommandKey(
  { key, code, metaKey, ctrlKey, altKey, shiftKey }: Pressed,
  letter: string,
) {
  if (!metaKey || ctrlKey || altKey || shiftKey) return false
  return (
    key.toLowerCase() === letter || (code === 'Key' + letter.toUpperCase() && !/^[a-z]$/i.test(key))
  )
}
