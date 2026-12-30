import { AppState } from 'react-native'

/**
 * Tells each time the app is back from the background, until the returned stop is called. The system stops the
 * app there and cuts its connections, often without a word to it.
 */
export function onReturn(listener: () => void) {
  let isAway = AppState.currentState === 'background'
  const changes = AppState.addEventListener('change', (state) => {
    if (state === 'background') isAway = true
    if (state !== 'active' || !isAway) return
    isAway = false
    listener()
  })
  return () => changes.remove()
}
