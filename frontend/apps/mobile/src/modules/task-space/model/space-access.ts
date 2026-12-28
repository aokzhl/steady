import type { TaskSpace } from '@steady/task-sync'
import { tasksFor } from '../service/task-spaces'

/**
 * Watches the space of `owner` until the returned stop is called. Opening the file or the watch
 * can fail as well as reading it: `onError` hears of each.
 */
export function watchSpace(
  owner: string,
  watch: (space: TaskSpace, onError: (error: unknown) => void) => () => void,
  onError: () => void,
) {
  let active = true
  let stop = () => {}
  const fail = (error: unknown) => {
    console.error('Steady tasks', error)
    if (active) onError()
  }
  void Promise.resolve()
    .then(() => {
      if (active) stop = watch(tasksFor(owner), fail)
    })
    .catch(fail)
  return () => {
    active = false
    stop()
  }
}
