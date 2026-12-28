import { observer } from 'mobx-react-lite'
import { useEffect, useState } from 'react'
import { Alert } from '@/shared/ui/alert'
import type { OpenSpace } from '../model/open-space'
import type { ShownRows } from '../commons/model/rows'
import { ScreenTasks } from '../model/screen-tasks'
import { markFailed, notRestored, SkipProblem } from '../commons/ui/row-problems'
import { TaskDetails } from '../task-details'

/**
 * What the user does with the tasks on a screen: their marks, and whose details are open. They stay open
 * while the screen is of the task, see `ShownRows`. `ListRow` draws a row with it, `TaskProblems` and
 * `OpenedDetails` the rest.
 */
export function useOpenTasks(space: OpenSpace, shown: ShownRows) {
  const [tasks] = useState(() => new ScreenTasks(space))
  useEffect(() => tasks.follow(shown), [tasks, shown])
  return tasks
}

/** What could not be done with a row; the details tell it themselves while they are open. */
export const TaskProblems = observer(function TaskProblems({ tasks }: { tasks: ScreenTasks }) {
  if (tasks.sheet !== null) return null
  const { complete, skip, restore } = tasks.commands
  return (
    <>
      {complete.isFailed && <Alert>{markFailed}</Alert>}
      <SkipProblem skip={skip} />
      {restore.isFailed && <Alert>{notRestored}</Alert>}
    </>
  )
})

/** The details the user opened over the screen. */
export const OpenedDetails = observer(function OpenedDetails({ tasks }: { tasks: ScreenTasks }) {
  const { sheet } = tasks
  return sheet && <TaskDetails key={sheet.key} sheet={sheet} />
})
