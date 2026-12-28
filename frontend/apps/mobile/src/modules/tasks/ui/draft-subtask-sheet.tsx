import type { DraftChild, PomodoroPlan } from '@steady/task-sync'
import { noteProblem } from '@steady/task-sync/task-note'
import { normalTitle, titleProblem } from '@steady/task-sync/task-title'
import { observer } from 'mobx-react-lite'
import { useRef, useState } from 'react'
import { Keyboard, View, type TextInputInstance } from 'react-native'
import { TaskTools } from '@/modules/focus'
import { LabelsField, useLabelPicker } from '@/modules/labels'
import { useLabels } from '@/modules/space'
import { Action } from '@/shared/ui/action'
import { Sheet } from '@/shared/ui/sheet'
import { TextField } from '@/shared/ui/text-field'
import { useNoteEditor } from '../model/note-editor'
import { NoteBar } from './note-bar'
import { NoteField } from './note-field'
import { NotSaved } from './not-saved'

/**
 * A subtask of the form «Новая задача» with its own title, labels and note. Everything goes into the
 * draft as it is typed; an emptied title gives way to the one it opened with.
 */
export const DraftSubtaskSheet = observer(function DraftSubtaskSheet({
  child,
  parentPlan,
  save,
  failed,
  onChange,
  onSetLabel,
  onRemove,
  onClose,
}: {
  child: DraftChild
  /** The pomodoro settings of the task being created; null for the general ones. */
  parentPlan: PomodoroPlan | null
  /** Writes the draft now; false if it could not be. */
  save: () => Promise<boolean>
  /** The last change could not be written. */
  failed: boolean
  onChange: (change: Partial<DraftChild>) => void
  onSetLabel: (label: string, given: boolean) => void
  onRemove: () => void
  onClose: () => void
}) {
  const labels = useLabels()
  const field = useRef<TextInputInstance>(null)
  const [openedWith] = useState(child.title)
  /** Whether the title was to be kept: only then its problem shows. */
  const [tried, setTried] = useState(() => titleProblem(child.title) !== null)
  const picker = useLabelPicker(({ id }, given) => onSetLabel(id, given))
  const note = child.note ?? ''
  const editor = useNoteEditor({
    note,
    change: (text) => onChange({ note: text === '' ? null : text }),
    save,
  })

  function leaveFields() {
    // The editor of the note does not hear `Keyboard.dismiss`.
    void editor.leave()
    Keyboard.dismiss()
  }
  async function close() {
    if (!(await editor.leave())) return
    const title = child.title.trim() === '' ? openedWith : child.title
    if (titleProblem(title) !== null) {
      setTried(true)
      return field.current?.focus()
    }
    if (title !== child.title || normalTitle(title) !== title)
      onChange({ title: normalTitle(title) })
    onClose()
  }

  return (
    <Sheet
      title="Подзадача"
      onClose={close}
      onBack={() => void close()}
      fit
      testID="draft-subtask"
      keyboardBar={editor.bar && <NoteBar editor={editor} />}
      footer={
        <>
          <Action
            label="Удалить подзадачу"
            variant="quiet"
            testID="remove-draft-subtask"
            onPress={onRemove}
          />
          <View style={{ flex: 1 }} />
          <Action label="Готово" testID="draft-subtask-done" onPress={() => void close()} />
        </>
      }
    >
      <TextField
        ref={field}
        label="Название подзадачи"
        value={child.title}
        error={tried ? (titleProblem(child.title) ?? undefined) : undefined}
        returnKeyType="done"
        submitBehavior="blurAndSubmit"
        onChangeText={(title) => onChange({ title })}
        testID="draft-subtask-title"
      />
      <LabelsField
        value={(labels.data ?? []).filter(({ id }) => child.labels.includes(id))}
        picker={picker}
        onOpen={leaveFields}
      />
      <NoteField
        editor={editor}
        text={note}
        status={note === '' || failed ? null : 'saved'}
        problem={noteProblem(note)}
      />
      <TaskTools
        titleNow={() => child.title}
        plan={child.pomodoroPlan ?? null}
        parentPlan={parentPlan}
        subtask
        onOpen={leaveFields}
        onChange={async (pomodoroPlan) => onChange({ pomodoroPlan })}
      />
      {failed && <NotSaved testID="retry-draft-subtask" onRetry={() => void save()} />}
    </Sheet>
  )
})
