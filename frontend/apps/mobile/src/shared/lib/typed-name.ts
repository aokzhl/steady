import type { NameKeeper } from '@steady/task-sync/name-keeper'
import { useEffect, useSyncExternalStore } from 'react'
import { Alert as SystemDialog, AppState } from 'react-native'

/** Where the user types a name: in the drawer, or in the heading of the list of the named thing. */
export type NamePlace = 'drawer' | 'heading'

/**
 * The name the user is typing, of a new thing of its kind or of one they rename. It lives with the
 * open space, not with the field on screen: a name that could not be kept waits with its problem
 * whatever was closed meanwhile. Leaving the field saves it, and so does the app going to the
 * background, see `useSavedNames`.
 */
export type TypedName = NameKeeper<NamePlace>

/** What has a name, as the lists of the space give it. */
type Named = { id: string; name: string; revisions: { name: number } }

export function isNamedAt(names: TypedName, id: string | null, place: NamePlace) {
  const edit = names.state()
  return edit !== null && edit.id === id && edit.place === place
}

/**
 * Opens the field at `place` for the name of `thing`, or of a new one with null. Another name
 * that cannot be kept comes first: the user gives it up or goes back to it.
 */
export async function beginName(names: TypedName, thing: Named | null, place: NamePlace) {
  const opened = await names.start(
    thing && { id: thing.id, name: thing.name, revision: thing.revisions.name },
    place,
  )
  const stuck = names.state()
  if (opened || stuck === null) return
  SystemDialog.alert(
    `Название «${stuck.name.trim()}» не сохранено`,
    stuck.problem ?? undefined,
    [
      { text: 'Оставить', style: 'cancel' },
      {
        text: 'Отменить правку',
        style: 'destructive',
        onPress() {
          names.cancel()
          void beginName(names, thing, place)
        },
      },
    ],
    { cancelable: true },
  )
}

/** The user left the field of `id` at `place`; another field may be open by then. */
export function leaveName(names: TypedName, id: string | null, place: NamePlace) {
  if (isNamedAt(names, id, place)) void names.save(false)
}

/** Gives up the name typed in the drawer, as the system back does; false without one. */
export function cancelInDrawer(names: TypedName) {
  if (names.state()?.place !== 'drawer') return false
  names.cancel()
  return true
}

/** Saves the typed name as the app goes to the background, where the system may unload it. */
export function useSavedNames(names: TypedName) {
  useEffect(() => {
    const app = AppState.addEventListener('change', (state) => {
      // «inactive» is also a glance at the notifications: a half-typed name is not finished yet.
      if (state === 'background') void names.save(false)
    })
    return () => app.remove()
  }, [names])
}

/**
 * What the name being typed at `place` belongs to, by its id: null is a new thing, undefined is no
 * name there. Its letters are not in it, so only the field itself draws anew with each.
 */
export function useNamedAt(names: TypedName, place: NamePlace) {
  return useSyncExternalStore(names.subscribe, () => {
    const edit = names.state()
    return edit?.place === place ? edit.id : undefined
  })
}
