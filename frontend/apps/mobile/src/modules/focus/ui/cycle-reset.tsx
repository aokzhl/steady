import type { PomodoroPlan } from '@steady/task-sync'
import { cycleResetLabel } from '@steady/task-sync/time-session'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import { View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { useResetCycle } from '../model/pomodoro-settings'
import { useFocus } from './focus-provider'

/** «Сбросить цикл: 2 из 4»: the full pomodoros towards the long break of `plan`. */
export function CycleReset({ plan }: { plan: PomodoroPlan }) {
  const { owner, settings } = useFocus()
  const reset = useResetCycle(owner)
  if (settings === null) return null
  return (
    <View style={{ alignItems: 'center' }}>
      <Action
        label={cycleResetLabel(settings.cycle, plan)}
        icon={RotateCcw}
        variant="quiet"
        centered
        testID="reset-cycle"
        disabled={settings.cycle === 0 || reset.isPending}
        onPress={() => reset.mutate()}
      />
      {reset.isError && <Alert>Не удалось сбросить цикл. Повторите попытку.</Alert>}
    </View>
  )
}
