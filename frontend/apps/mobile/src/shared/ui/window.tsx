import { useEffect, useSyncExternalStore } from 'react'
import { Modal, type ModalProps } from 'react-native'

/** How long the system still closes the last window after it is gone from the tree, in ms. */
const closing = 600

let open = 0
let clear = true
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
function tell(next: boolean) {
  if (clear === next) return
  clear = next
  for (const listener of listeners) listener()
}
function opened() {
  clearTimeout(timer)
  open++
  tell(false)
  return () => {
    open--
    if (open === 0) timer = setTimeout(() => tell(true), closing)
  }
}

/** The `Modal` of a sheet, a menu or a screen over the others, known to `useNoWindows` while it is there. */
export function Window(props: ModalProps) {
  useEffect(opened, [])
  return <Modal {...props} />
}

/**
 * Whether no `Window` is open: iPhone shows a second one only over the first, and React Native takes one it
 * did not show for shown. What opens by itself waits for it.
 */
export const useNoWindows = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    () => clear,
  )
