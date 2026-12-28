import type { PomodoroPlan } from '@steady/task-sync'
import { observer } from 'mobx-react-lite'
import { useEffect, useState } from 'react'
import { Alert as SystemDialog } from 'react-native'
import { assertDone, planOfNext, useTaskPlan } from '../model/task-plan'
import { useFocus } from './focus-provider'
import { PlanSheet } from './plan-sheet'

/**
 * «Настроить помодоро…» at `place`, as `configure` names it: starts a pomodoro of a task with settings for
 * this time, or for the task too. It stands apart from the menu that opens it, whose row goes with the task.
 */
export const LaunchSheet = observer(function LaunchSheet({ place }: { place: string }) {
  const { configuring, closeConfigure } = useFocus()
  if (configuring?.place !== place) return null
  const { occurrence } = configuring
  return <Launch key={occurrence} occurrence={occurrence} place={place} onClose={closeConfigure} />
})

const Launch = observer(function Launch({
  occurrence,
  place,
  onClose,
}: {
  occurrence: string
  place: string
  onClose: () => void
}) {
  const { space, store, settings, openFull } = useFocus()
  const { owner = null, opening = 0 } = space ?? {}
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
  if (store === null || opened === null) return null
  return (
    <PlanSheet
      launch
      plan={opened.plan}
      title={opened.title}
      onSave={async (chosen, remember) => {
        const launch = { plan: chosen, remember, basedOn: opened.revision }
        assertDone(await store.start('pomodoro', occurrence, launch))
        openFull(place)
      }}
      onClose={onClose}
    />
  )
})
