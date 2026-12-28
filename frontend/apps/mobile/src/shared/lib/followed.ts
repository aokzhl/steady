import { createAtom } from 'mobx'

/**
 * Lets MobX follow a keeper of `@steady/task-sync`, which tells its listeners of each change: call the
 * result where its state is read. It listens only while somebody follows.
 */
export function followed(subscribe: (listener: () => void) => () => void) {
  let stop = () => {}
  const atom = createAtom(
    'keeper',
    () => {
      stop = subscribe(() => atom.reportChanged())
    },
    () => stop(),
  )
  return () => void atom.reportObserved()
}
