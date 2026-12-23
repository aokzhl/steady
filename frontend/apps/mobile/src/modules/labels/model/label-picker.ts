import type { TaskLabel } from '@steady/task-sync'
import { labelChoices, takesLinks } from '@steady/task-sync/label'
import { useMutation } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { command } from '@/modules/task-space'
import { useMovingRows } from '@/shared/lib/moving-rows'
import type { Labels } from './labels'

/** Gives a task a label or takes it away; every choice is kept at once. */
export type SetLabel = (label: TaskLabel, assigned: boolean) => void

/**
 * The choice of labels for a task: whether its sheet is open and the name typed in it. It lives with
 * the form or the details, not with the sheet: a name whose label could not be created outlives it.
 */
export function useLabelPicker(labels: Labels, onSet: SetLabel) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const rows = useMovingRows()
  /** Whether a label is being written, at the moment of a tap: the mutation tells it a moment later. */
  const writing = useRef(false)
  const { mutate, reset, isPending, isError } = useMutation({
    mutationFn: labels.create,
    // The sheet may be closed by then: the task still gets the label.
    onSuccess(label, name) {
      onSet(label, true)
      setTyped((text) => (text === name ? '' : text))
      // The whole list comes back under the finger.
      rows.moved()
    },
    onSettled() {
      writing.current = false
    },
    ...command,
  })
  /** The labels to choose from: not one the server refused, whose links it would refuse too. */
  const offered = (labels.all ?? []).filter(takesLinks)
  return {
    open,
    show: () => setOpen(true),
    /** The user is done with the sheet; a name that is not created yet stays until it is. */
    close() {
      setOpen(false)
      if (!writing.current && !isError) setTyped('')
    },
    /** The task takes no labels any more; what was typed stays to be read. */
    interrupt: () => setOpen(false),
    typed,
    type(text: string) {
      setTyped(text)
      if (isError) reset()
    },
    /** Creates the label with the typed name, or takes the one that has it, and gives it to the task. */
    create() {
      if (writing.current) return
      writing.current = true
      mutate(typed)
    },
    creating: isPending,
    /** The last label could not be created; the name is still typed. */
    failed: isError,
    /** Gives a label or takes it away, unless the rows have just moved under the finger. */
    set(label: TaskLabel, assigned: boolean) {
      if (!rows.still()) return
      if (isError) reset()
      onSet(label, assigned)
    },
    offered,
    /** The typed name of a label that is not there; null without one. */
    unsaved: labelChoices(offered, typed).create,
  }
}

export type LabelPicker = ReturnType<typeof useLabelPicker>
