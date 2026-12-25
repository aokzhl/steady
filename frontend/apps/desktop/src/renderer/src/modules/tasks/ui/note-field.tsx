import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { Check } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { NoteState } from '@steady/task-sync/note-keeper'
import { Button } from '@/shared/ui/button'
import type { Notes } from '../model/notes'
import { NoteEditor } from './note-editor'

type NoteFieldProps = {
  heading?: string
  note: string
  /** Whether it is saved; null while something else tells it. */
  status: NoteState['status'] | null
  problem: string | null
  onChange: (note: string) => void
  onLeave?: () => void
  /** Saves the note again after a failure. */
  retry?: () => void
  readOnly?: boolean
}

/** «Заметка» with its text and whether it is saved. */
export function NoteField({
  heading = 'Заметка',
  note,
  status,
  problem,
  onChange,
  onLeave,
  retry,
  readOnly = false,
}: NoteFieldProps) {
  const id = useId()
  /** Whether the user changed it: an empty note nobody touched has nothing saved to tell. */
  const [touched, setTouched] = useState(false)
  const told = status === 'failed' || (!readOnly && (touched || note !== '' || status === 'saving'))
  return (
    <section className="detail-section" aria-labelledby={id}>
      <div className="note-heading">
        <h3 id={id}>{heading}</h3>
        {status && told && (
          <span className="note-status" data-status={status}>
            {status === 'saving' && 'Сохраняется…'}
            {status === 'saved' && (
              <>
                <Check aria-hidden /> Сохранено
              </>
            )}
            {status === 'failed' && (
              <>
                <span role="alert">Не сохранено</span>
                {!problem && retry && (
                  <>
                    {' · '}
                    <Button type="button" variant="link" size="xs" onClick={retry}>
                      Повторить
                    </Button>
                  </>
                )}
              </>
            )}
          </span>
        )}
      </div>
      <NoteEditor
        note={note}
        onChange={(next) => {
          setTouched(true)
          onChange(next)
        }}
        onLeave={onLeave}
        readOnly={readOnly}
        labelledBy={id}
        describedBy={problem ? id + 'problem' : undefined}
      />
      {problem && (
        <p id={id + 'problem'} role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </section>
  )
}

/** The place of a note that is being read: what is under it does not move away from a press. */
function ReadingNote() {
  return (
    <div aria-hidden className="detail-section">
      <div className="note-heading">
        <h3>Заметка</h3>
      </div>
      <div className="note-editor">
        <div className="tiptap" />
      </div>
    </div>
  )
}

type TaskNoteProps = {
  notes: Notes
  /** The id of the task. */
  task: string
  /** The note this device has with its revision; null until it is known. */
  stored: { note: string | null; revision: number } | null
  readOnly: boolean
  /** The user changes the note. */
  onEdit: () => void
  /**
   * Why the task takes no changes, as while it is deleted; without a note there is nothing to read
   * then. Null while it can be changed.
   */
  blocked: string | null
}

/**
 * The note of the task in its details, which saves itself while the user types. What a deletion or
 * the archive on another device met stays there to be copied, and a restoration saves it.
 */
export const TaskNote = observer(function TaskNote({
  notes,
  task,
  stored,
  onEdit,
  readOnly,
  blocked,
}: TaskNoteProps) {
  const keeper = notes.of(task)
  const { note, status, problem } = useSyncExternalStore(keeper.subscribe, keeper.state)
  useEffect(() => notes.show(task), [notes, task])
  useEffect(() => {
    if (stored) keeper.receive(stored.note, stored.revision)
  }, [keeper, stored])
  const met = blocked !== null && status !== 'saved'
  const wasMet = useRef(false)
  useEffect(() => {
    if (wasMet.current && blocked === null) void keeper.save()
    wasMet.current = met
  }, [met, blocked, keeper])
  if (!stored && status === 'saved') return blocked === null && <ReadingNote />
  if (blocked !== null && note === '') return null
  return (
    <NoteField
      note={note}
      status={status}
      problem={met && status === 'failed' ? blocked : problem}
      onChange={(next) => {
        onEdit()
        keeper.change(next)
      }}
      onLeave={() => void keeper.save()}
      retry={() => void keeper.save()}
      readOnly={readOnly}
    />
  )
})
