import { useState } from 'react'
import { useSavePlan } from '../model/task-plan'
import { useFocus } from './focus-provider'
import { PlanSheet } from './plan-sheet'

/** «Параметры помодоро» of the open space; nothing until they are read. */
export function GeneralPlanSheet({ onClose }: { onClose: () => void }) {
  const { owner, settings } = useFocus()
  const save = useSavePlan(owner)
  /** The ones it was opened with, whatever comes meanwhile. */
  const [opened] = useState(settings)
  if (opened === null) return null
  return (
    <PlanSheet
      plan={opened.plan}
      onSave={(plan) => save.mutateAsync({ task: null, plan })}
      onClose={onClose}
    />
  )
}
