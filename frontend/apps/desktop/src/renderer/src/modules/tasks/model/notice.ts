import { useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { refusalOf } from '@steady/task-sync/task-refusal'

/** What a command just did, with the way to undo it, or why it did nothing. */
export type Notice = {
  label: string
  /** The way back, and what to tell when it did not work; null without one. */
  undo: { run: () => Promise<void>; failure: string } | null
  /**
   * Where the focus is after the command, so that the notice is next to it in the page and the
   * keyboard reaches «Отменить»: at the list by default, else in the sidebar or at the quick add.
   */
  near?: 'sidebar' | 'line'
  /** The id of the task the undo leaves nothing of, with its subtasks. */
  takes?: string
  /** The occurrence that was just moved to another day. */
  moved?: string
}

/** How long a notice stays, in ms, as in the design. */
const shownFor = 5500

/**
 * The only notice of the window: a new one takes its place, and it goes away by itself or once it
 * is undone. It stays while the user is on it with the keyboard or its undo runs, so a failure can
 * be read and repeated.
 */
export function useNotice() {
  const [notice, setNotice] = useState<Notice | null>(null)
  const [held, setHeld] = useState(false)
  /** When it was shown, for one that only moves to another place of the page. */
  const [shownAt, setShownAt] = useState(0)
  const show = useCallback((next: Notice) => {
    setShownAt(performance.now())
    setNotice(next)
  }, [])
  const undoing = useMutation({
    mutationFn: async ({ undo }: Notice) => undo?.run(),
    onSuccess: (_result, undone) => setNotice((shown) => (shown === undone ? null : shown)),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  // The outcome of an earlier notice says nothing about this one.
  const own = notice !== null && undoing.variables === notice
  const pending = own && undoing.isPending
  useEffect(() => {
    if (notice === null || held || pending) return
    const timer = setTimeout(() => setNotice(null), shownFor)
    return () => clearTimeout(timer)
  }, [notice, held, pending])
  const { mutateAsync } = undoing
  /** Undoes what the notice tells; true once there is nothing to press any more, undone or refused. */
  const undo = useCallback(async () => {
    if (notice === null || pending) return false
    try {
      await mutateAsync(notice)
      return true
    } catch (error) {
      return refusalOf(error) !== null
    }
  }, [notice, pending, mutateAsync])
  const refusal = own && undoing.isError ? refusalOf(undoing.error) : null
  return {
    notice,
    /** Why it could not be undone, in the words of the space if it refused; null until then. */
    failure: own && undoing.isError ? (refusal ?? notice.undo?.failure ?? null) : null,
    /** Whether the space refused the undo: another try would be refused as well. */
    refused: refusal !== null,
    pending,
    show,
    shownAt,
    /** Keeps the notice while the focus is on it. */
    hold: setHeld,
    undo,
  }
}
