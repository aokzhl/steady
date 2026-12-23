import { createNameKeeper, type NameKeeperPorts } from '@steady/task-sync/name-keeper'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Alert as SystemDialog, AppState } from 'react-native'
import { holdUnsavedInput } from './unsaved-input'

/** Where the user types a name: in the drawer, or in the heading of the list of the named thing. */
export type NamePlace = 'drawer' | 'heading'

/** What has a name, as the lists of the space give it. */
type Named = { id: string; name: string; revisions: { name: number } }

/** Logs why a name was not written; its field tells only that it was not. */
const logged =
  <Args extends unknown[], Result>(write: (...args: Args) => Promise<Result>) =>
  async (...args: Args) => {
    try {
      return await write(...args)
    } catch (error) {
      console.error('Steady name', error)
      throw error
    }
  }

/**
 * The name the user is typing, of a new thing of its kind or of one they rename. It lives with the
 * open space, not with the field on screen: a name that could not be kept waits with its problem
 * whatever was closed meanwhile. Leaving the field saves it, and so does the app going to the
 * background, where the system may unload it. `loss` tells what leaving the space without it loses.
 * The ports are those of the first call.
 */
export function useTypedName({
  loss,
  ...ports
}: Pick<NameKeeperPorts, 'create' | 'rename' | 'problem'> & { loss: string }) {
  const [names] = useState(() => {
    const keeper = createNameKeeper<NamePlace>({
      create: logged(ports.create),
      rename: logged(ports.rename),
      problem: ports.problem,
      hold: (save) => holdUnsavedInput({ save, loss }),
    })
    const isAt = (id: string | null, place: NamePlace) => {
      const edit = keeper.state()
      return edit !== null && edit.id === id && edit.place === place
    }
    /**
     * Opens the field at `place` for the name of `thing`, or of a new one with null. Another name
     * that cannot be kept comes first: the user gives it up or goes back to it.
     */
    async function begin(thing: Named | null, place: NamePlace) {
      const opened = await keeper.start(
        thing && { id: thing.id, name: thing.name, revision: thing.revisions.name },
        place,
      )
      const stuck = keeper.state()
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
              keeper.cancel()
              void begin(thing, place)
            },
          },
        ],
        { cancelable: true },
      )
    }
    return {
      ...keeper,
      begin,
      isAt,
      /** The user left the field of `id` at `place`; another field may be open by then. */
      leave(id: string | null, place: NamePlace) {
        if (isAt(id, place)) void keeper.save(false)
      },
      /** Gives up the name typed in the drawer, as the system back does; false without one. */
      cancelInDrawer() {
        if (keeper.state()?.place !== 'drawer') return false
        keeper.cancel()
        return true
      },
    }
  })
  useEffect(() => names.end, [names])
  useEffect(() => {
    const app = AppState.addEventListener('change', (state) => {
      // «inactive» is also a glance at the notifications: a half-typed name is not finished yet.
      if (state === 'background') void names.save(false)
    })
    return () => app.remove()
  }, [names])
  return names
}

export type TypedName = ReturnType<typeof useTypedName>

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
