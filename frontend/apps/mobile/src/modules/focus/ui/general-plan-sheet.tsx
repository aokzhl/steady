import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { assertDone } from '../model/task-plan'
import { useFocus } from './focus-provider'
import { PlanSheet } from './plan-sheet'

/** «Параметры помодоро» of the open space; nothing until they are read. */
export const GeneralPlanSheet = observer(function GeneralPlanSheet({
  onClose,
}: {
  onClose: () => void
}) {
  const { store, settings } = useFocus()
  /** The ones it was opened with, whatever comes meanwhile. */
  const [opened] = useState(settings)
  if (store === null || opened === null) return null
  return (
    <PlanSheet
      plan={opened.plan}
      onSave={async (plan) => assertDone(await store.savePlan(plan))}
      onClose={onClose}
    />
  )
})
