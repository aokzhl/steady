import { ChevronRight, FileText } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { AssistantChat, ShownResult } from '@steady/stores/assistant'
import type { ReferredTask } from '@steady/task-sync'
import { noteQuote } from '@steady/task-sync/note-quote'
import { pathLabel } from '@steady/task-sync/subtask'
import { useAssistant } from '../model/assistant-context'
import { useReferred } from '../model/use-referred'

type ShownNotesProps = {
  shown: Extract<ShownResult, { kind: 'notes' }>
  watchTasks: AssistantChat['watchTasks']
}

/** The notes the Assistant has found, each quoted out of the note as it is now: a row opens its task. */
export const ShownNotes = observer(function ShownNotes({ shown, watchTasks }: ShownNotesProps) {
  const { notes } = shown
  const tasks = useReferred(
    watchTasks,
    notes.map(({ task }) => task),
  )
  return (
    <section className="assistant-card" aria-label="Найденные заметки">
      {tasks === null && (
        <p className="assistant-row assistant-row-gone">Не удалось прочитать заметки</p>
      )}
      <ul className="assistant-notes">
        {tasks?.map((task, index) => (
          <li key={index}>
            {task ? (
              <NoteLink {...task} words={notes[index]!.words} />
            ) : (
              <p className="assistant-row assistant-row-gone">Задачи больше нет</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
})

const NoteLink = observer(function NoteLink({
  item,
  note,
  words,
}: ReferredTask & { words: string | null }) {
  const { desk } = useAssistant()
  // The note may have lost the words since.
  const quote = noteQuote(note, words) ?? noteQuote(note, null)
  const [what, bare] = item.parent
    ? ['подзадачи', 'Подзадача без заметки']
    : ['задачи', 'Задача без заметки']
  const deleted = item.deletedAt === null ? '' : 'удалённой '
  return (
    <button
      type="button"
      className="assistant-row assistant-open assistant-note"
      onClick={() => desk?.openTask(item)}
    >
      <FileText aria-hidden />
      <span className="assistant-row-body">
        <span className="assistant-quote">
          {quote ? (
            <>
              {quote.before}
              {quote.words && <mark>{quote.words}</mark>}
              {quote.after}
            </>
          ) : (
            pathLabel(item)
          )}
        </span>
        <span className="assistant-row-meta">
          {quote ? `Заметка ${deleted}${what} «${pathLabel(item)}»` : bare}
        </span>
      </span>
      <ChevronRight aria-hidden />
    </button>
  )
})
