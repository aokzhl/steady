import type { PomodoroPlan } from '@steady/task-sync'
import { useEffect, useState } from 'react'
import { Alert as SystemDialog } from 'react-native'
import { useStartSession } from '../model/session'
import { planOfNext, useTaskPlan } from '../model/task-plan'
import { useFocus } from './focus-provider'
import { PlanSheet } from './plan-sheet'

/**
 * «Настроить помодоро…» at `place`, as `configure` names it: starts a pomodoro of a task with settings for
 * this time, or for the task too. It stands apart from the menu that opens it, whose row goes with the task.
 */
export function LaunchSheet({ place }: { place: string }) {
  const { configuring, closeConfigure } = useFocus()
  if (configuring?.place !== place) return null
  const { occurrence } = configuring
  return <Launch key={occurrence} occurrence={occurrence} place={place} onClose={closeConfigure} />
}

function Launch({
  occurrence,
  place,
  onClose,
}: {
  occurrence: string
  place: string
  onClose: () => void
}) {
  const { owner, opening, settings, openFull } = useFocus()
  const start = useStartSession(owner)
  const { task, failed } = useTaskPlan(owner, occurrence, opening)
  const plan = task ? planOfNext(task, settings?.plan ?? null) : null
  /** The task as the sheet opened: what is typed stays, whatever becomes of the task meanwhile. */
  const [opened, setOpened] = useState<{
    title: string
    plan: PomodoroPlan
    revision: number
  } | null>(null)
  if (opened === null && task && plan)
    setOpened({ title: task.title, plan, revision: task.revision })
  const unreadable = opened === null && (failed || task === null)
  useEffect(() => {
    if (!unreadable) return
    onClose()
    SystemDialog.alert(
      'Не удалось открыть параметры',
      task === null ? 'Задачи больше нет.' : 'Повторите попытку.',
    )
  }, [unreadable, task, onClose])
  if (opened === null) return null
  return (
    <PlanSheet
      launch
      plan={opened.plan}
      title={opened.title}
      onSave={async (chosen, remember) => {
        await start.mutateAsync({
          tool: 'pomodoro',
          occurrence,
          plan: chosen,
          remember,
          basedOn: opened.revision,
        })
        openFull(place)
      }}
      onClose={onClose}
    />
  )
}
