import { useMemo, type DependencyList } from 'react'
import { computed } from 'mobx'

/**
 * What `read` makes of the stores, for an `observer` that is to be drawn only with another answer: each of
 * many rows asks whether it is the selected one. `deps` are the values of the render it uses.
 */
export const useComputed = <T>(read: () => T, deps: DependencyList): T =>
  // oxlint-disable-next-line react/use-memo, react-hooks/exhaustive-deps -- the rule checks the callers
  useMemo(() => computed(read), deps).get()
