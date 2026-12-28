import type { PomodoroPlan } from '@steady/task-sync'
import { cycleResetLabel } from '@steady/task-sync/time-session'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import { observer } from 'mobx-react-lite'
import { View } from 'react-native'
import { useCommand } from '@/shared/lib/use-command'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { useFocus } from './focus-provider'

/** «Сбросить цикл: 2 из 4»: the full pomodoros towards the long break of `plan`. */
export const CycleReset = observer(function CycleReset({ plan }: { plan: PomodoroPlan }) {
  const { store, settings } = useFocus()
  const reset = useCommand(async () => store?.resetCycle() ?? null)
  if (settings === null) return null
  return (
    <View style={{ alignItems: 'center' }}>
      <Action
        label={cycleResetLabel(settings.cycle, plan)}
        icon={RotateCcw}
        variant="quiet"
        centered
        testID="reset-cycle"
        disabled={settings.cycle === 0 || reset.isRunning}
        onPress={() => void reset.run()}
      />
      {reset.result && <Alert>{reset.result}</Alert>}
    </View>
  )
})
