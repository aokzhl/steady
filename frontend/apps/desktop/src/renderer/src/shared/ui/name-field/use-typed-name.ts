import { useSyncExternalStore } from 'react'
import type { NameKeeper } from '@steady/task-sync/name-keeper'

/**
 * The name being typed and the last one that lost its thing. Only what shows them reads them: they
 * change with every letter.
 */
export function useTypedName<Place extends string>(names: NameKeeper<Place>) {
  return {
    edit: useSyncExternalStore(names.subscribe, names.state),
    /** A typed name whose thing was deleted on another device; null without one. */
    lost: useSyncExternalStore(names.subscribe, names.lost),
  }
}
