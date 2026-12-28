import { useState } from 'react'

/** Whether the mark a row shows is of this user, so that it is drawn: `marking` as it changed. */
export function useOwnMark(completed: boolean, marking: boolean) {
  const [mark, setMark] = useState({ completed, own: false })
  if (mark.completed === completed) return mark.own
  setMark({ completed, own: marking })
  return marking
}

/** A title, struck through from its start once it is done. */
export const Struck = ({
  done,
  own,
  children,
}: {
  done: boolean
  own: boolean
  children: string
}) => (
  <span className="struck" data-done={done || undefined} data-own={own || undefined}>
    {children}
  </span>
)
