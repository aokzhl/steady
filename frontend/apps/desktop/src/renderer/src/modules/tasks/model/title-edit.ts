import { useCallback, useRef, useState } from 'react'

/** An edit of the title in the details that is not saved yet. */
export type TitleEdit = {
  /** Saves it; false if it is not valid or could not be written, which the field explains. */
  save: () => Promise<boolean>
  focus: () => void
}

/**
 * Runs `action` once the edit is saved. A title that is not keeps the user in its field, whether it was
 * refused only now or as the press took the focus from it.
 */
export async function leaveTitle({ save, focus }: TitleEdit, action: () => void) {
  if (await save()) action()
  else focus()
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
    void leaveTitle(pending, action)
  }, [])
  return { editing, setTitleEdit, afterTitle }
}
