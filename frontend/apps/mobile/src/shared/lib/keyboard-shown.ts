import { useEffect, useState } from 'react'
import { Keyboard, Platform } from 'react-native'

/** Whether the keyboard covers the bottom of the screen, so nothing has to stay clear of it. */
export function useKeyboardShown() {
  const [shown, setShown] = useState(() => Keyboard.isVisible())
  useEffect(() => {
    // Android has no events before the keyboard moves.
    const [show, hide] =
      Platform.OS === 'ios'
        ? (['keyboardWillShow', 'keyboardWillHide'] as const)
        : (['keyboardDidShow', 'keyboardDidHide'] as const)
    const listeners = [
      Keyboard.addListener(show, () => setShown(true)),
      Keyboard.addListener(hide, () => setShown(false)),
    ]
    return () => listeners.forEach((listener) => listener.remove())
  }, [])
  return shown
}
