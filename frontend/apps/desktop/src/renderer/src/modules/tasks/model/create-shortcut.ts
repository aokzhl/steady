type Pressed = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>

/**
 * Whether the keys are ⌘N. A layout without Latin letters, such as the Russian one, gives its own
 * letter («т»), so there the place of the key decides.
 */
export function isCreateShortcut({ key, code, metaKey, ctrlKey, altKey, shiftKey }: Pressed) {
  if (!metaKey || ctrlKey || altKey || shiftKey) return false
  return key.toLowerCase() === 'n' || (code === 'KeyN' && !/^[a-z]$/i.test(key))
}
