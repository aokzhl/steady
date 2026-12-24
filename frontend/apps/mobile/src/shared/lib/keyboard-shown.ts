import { useEffect, useState } from 'react'
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller'

/** How high the keyboard stands, 0 without it, known as it starts to move, and whether it still moves. */
export function useKeyboard() {
  const [keyboard, setKeyboard] = useState(() => ({
    height: KeyboardController.isVisible() ? KeyboardController.state().height : 0,
    moves: false,
  }))
  useEffect(() => {
    const told = (moves: boolean, shown: boolean) => (event: { height: number }) =>
      setKeyboard((last) => {
        const height = shown ? event.height : 0
        return last.height === height && last.moves === moves ? last : { height, moves }
      })
    const listeners = [
      KeyboardEvents.addListener('keyboardWillShow', told(true, true)),
      KeyboardEvents.addListener('keyboardDidShow', told(false, true)),
      KeyboardEvents.addListener('keyboardWillHide', told(true, false)),
      KeyboardEvents.addListener('keyboardDidHide', told(false, false)),
    ]
    return () => listeners.forEach((listener) => listener.remove())
  }, [])
  return keyboard
}

/** How high the keyboard stands, known as it starts to move; 0 without it. */
export const useKeyboardHeight = () => useKeyboard().height

/** Whether the keyboard covers the bottom of the screen, so nothing has to stay clear of it. */
export const useKeyboardShown = () => useKeyboardHeight() > 0
