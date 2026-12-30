import { observer } from 'mobx-react-lite'
import { useEffect, useId } from 'react'
import { View } from 'react-native'
import { TaskAssistant } from '@/modules/assistant'
import { FocusOver, useFocus } from '@/modules/focus'
import { NoteBar, useNoteEditor } from '@/modules/task-note'
import { Sheet } from '@/shared/ui/sheet'
import { spacing } from '@/shared/ui/theme'
import type { TaskSheet } from '../model/task-sheet'
import { DetailsActions, RestoreAction } from './details-actions'
import {
  FixedFields,
  HistoryPart,
  LabelsPart,
  NotePart,
  OpenSchedule,
  PlaceField,
  PriorityField,
  ProjectField,
  ScheduleField,
  SubtasksPart,
  TitlePart,
  ToolsPart,
} from './details-fields'
import { DetailsProblems, NotRestorable, PlanProblem, whyNotRestorable } from './details-problems'

/**
 * The details of an occurrence: its title, schedule, priority, note, «Фокус ▾», the mark
 * and the deletion. They close with a task that left the list, unless what is typed is not kept
 * yet or it was moved to another day or project here. A deleted task can only be read and restored;
 * restored here, it stays open. One of an archived project can only be read. A subtask, which has the
 * project and the schedule of its task, opens over the details of that one or from the list.
 */
export const TaskDetails = observer(function TaskDetails({ sheet }: { sheet: TaskSheet }) {
  useEffect(() => sheet.start(), [sheet])
  const { isGone } = sheet
  useEffect(() => {
    if (isGone) sheet.owner.close(sheet)
  }, [sheet, isGone])
  return sheet.task && <OpenDetails sheet={sheet} />
})

/** Closes the details whose task left the list once nothing holds them. */
const ClosesWithTask = observer(function ClosesWithTask({
  sheet,
  place,
}: {
  sheet: TaskSheet
  place: string
}) {
  const { configuring } = useFocus()
  const isConfiguring = configuring?.place === place
  useEffect(() => sheet.setConfiguring(isConfiguring), [sheet, isConfiguring])
  const { isLeft } = sheet
  useEffect(() => {
    if (isLeft) sheet.owner.close(sheet)
  }, [sheet, isLeft])
  return null
})

const OpenDetails = observer(function OpenDetails({ sheet }: { sheet: TaskSheet }) {
  const place = useId()
  const editor = useNoteEditor(sheet.note)
  const { editing } = editor
  useEffect(() => sheet.attachEditor(editor))
  useEffect(() => sheet.setEditingNote(editing), [sheet, editing])
  useEffect(() => sheet.startEditing(), [sheet])
  const { parent, blocked, hasDetails, child, isDeleted, isArchived } = sheet
  const note = hasDetails && <NotePart sheet={sheet} editor={editor} />
  const labels = <LabelsPart sheet={sheet} />
  return (
    <>
      <ClosesWithTask sheet={sheet} place={place} />
      <Sheet
        title="Детали задачи"
        onClose={() => sheet.close()}
        onBack={() => void sheet.close()}
        // A deleted task is nothing to talk about.
        action={!isDeleted && <TaskAssistant onOpen={sheet.leaveFields} />}
        fit={blocked !== null || parent !== null}
        // The details of a subtask over these show it instead.
        {...(child === null ? { notice: sheet.space.notice } : {})}
        testID={parent ? 'child-details' : 'task-details'}
        keyboardBar={editor.bar && <NoteBar editor={editor} />}
        footer={
          whyNotRestorable(sheet) !== null ? null : isDeleted ? (
            <RestoreAction sheet={sheet} />
          ) : isArchived ? null : (
            <DetailsActions sheet={sheet} place={place} />
          )
        }
      >
        <PlaceField sheet={sheet} />
        <TitlePart sheet={sheet} />
        <NotRestorable sheet={sheet} />
        {(isArchived || parent) && !isDeleted && <FixedFields sheet={sheet} />}
        {blocked === null && !parent && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing['space-2'] }}>
            <ScheduleField sheet={sheet} />
            <PriorityField sheet={sheet} />
          </View>
        )}
        {blocked === null && !parent && <ProjectField sheet={sheet} />}
        {hasDetails && !parent && <SubtasksPart sheet={sheet} />}
        {/* The mockups draw the labels of a subtask over its note. */}
        {parent ? labels : note}
        {parent ? note : labels}
        <ToolsPart sheet={sheet} />
        <PlanProblem sheet={sheet} />
        <HistoryPart sheet={sheet} />
        <DetailsProblems sheet={sheet} />
        <OpenSchedule sheet={sheet} />
        <FocusOver place={place} />
        {child && <TaskDetails key={child.key} sheet={child} />}
      </Sheet>
    </>
  )
})
