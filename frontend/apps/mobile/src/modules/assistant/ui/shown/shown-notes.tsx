import type { AssistantChat, ShownResult } from '@steady/stores/assistant'
import type { ReferredTask } from '@steady/task-sync'
import { noteQuote } from '@steady/task-sync/note-quote'
import { pathLabel } from '@steady/task-sync/subtask'
import FileText from 'lucide-react-native/icons/file-text'
import { Text, View } from 'react-native'
import { useColors } from '@/shared/ui/theme'
import { useReferred } from '../../model/use-referred'
import { Card } from '../card'
import { said } from '../chat-text'
import { NoTask, TaskLink } from './task-link'

type ShownNotesProps = {
  shown: Extract<ShownResult, { kind: 'notes' }>
  watchTasks: AssistantChat['watchTasks']
}

/** The notes the Assistant has found, each quoted out of the note as it is now: a row opens its task. */
export const ShownNotes = ({ shown: { notes }, watchTasks }: ShownNotesProps) => {
  const { border } = useColors()
  const tasks = useReferred(
    watchTasks,
    notes.map(({ task }) => task),
  )
  return (
    <Card testID="shown-notes">
      {tasks === null && <NoTask>Не удалось прочитать заметки</NoTask>}
      {tasks?.map((task, index) => (
        <View key={index} style={{ borderTopWidth: index === 0 ? 0 : 1, borderTopColor: border }}>
          {task ? (
            <NoteRow {...task} words={notes[index]!.words} />
          ) : (
            <NoTask>Задачи больше нет</NoTask>
          )}
        </View>
      ))}
    </Card>
  )
}

const NoteRow = ({ item, note, words }: ReferredTask & { words: string | null }) => {
  const colors = useColors()
  // The note may have lost the words since.
  const quote = noteQuote(note, words) ?? noteQuote(note, null)
  const title = pathLabel(item)
  const [what, bare] = item.parent
    ? ['подзадачи', 'Подзадача без заметки']
    : ['задачи', 'Задача без заметки']
  const deleted = item.deletedAt === null ? '' : 'удалённой '
  const meta = quote ? `Заметка ${deleted}${what} «${title}»` : bare
  const { before, words: found, after } = quote ?? { before: title, words: '', after: '' }
  return (
    <TaskLink
      occurrence={item.id}
      label={`${before}${found}${after}, ${meta}`}
      mark={<FileText size={15} color={colors['muted-foreground']} />}
      meta={meta}
    >
      <Text style={{ ...said, color: colors.foreground }}>
        {before}
        {found !== '' && <Text style={{ backgroundColor: colors['note-highlight'] }}>{found}</Text>}
        {after}
      </Text>
    </TaskLink>
  )
}
