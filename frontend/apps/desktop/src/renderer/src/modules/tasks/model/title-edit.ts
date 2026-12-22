import { useCallback, useRef, useState } from 'react'

/** An edit of the title in the details that is not saved yet. */
export type TitleEdit = {
  /** Saves it; false if it is not valid or could not be written, which the field explains. */
  save: () => Promise<boolean>
  focus: () => void
}

/**
 * Keeps the user at a title they edited until it is saved or given up (spec #3, decision 3): what
 * would take its details away runs through `afterTitle`.
 */
export function useTitleEdit() {
  const edit = useRef<TitleEdit | null>(null)
  const [editing, setEditing] = useState(false)
  const setTitleEdit = useCallback((next: TitleEdit | null) => {
    edit.current = next
    setEditing(next !== null)
  }, [])
  const afterTitle = useCallback((action: () => void) => {
    const pending = edit.current
    if (!pending) return action()
    void pending.save().then((saved) => (saved ? action() : pending.focus()))
  }, [])
  return { editing, setTitleEdit, afterTitle }
}
