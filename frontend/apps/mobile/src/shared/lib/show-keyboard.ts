import type { RefObject } from 'react'
import { Keyboard, Platform, type TextInputInstance } from 'react-native'

/**
 * Brings the keyboard to the field a sheet or a step opens with. Android gives it only to a field focused once
 * the window of the sheet has the focus, which may come a moment after the sheet is on screen.
 */
export function showKeyboard(field: RefObject<TextInputInstance | null>) {
  if (Platform.OS !== 'android') return
  const focusAnew = () => {
    field.current?.blur()
    field.current?.focus()
  }
  focusAnew()
  setTimeout(() => {
    if (field.current?.isFocused() && !Keyboard.isVisible()) focusAnew()
  }, 250)
}
