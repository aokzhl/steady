import type { Session } from '@steady/stores'
import {
  adjustedTime,
  canAdjust,
  isAdjustment,
  mostAdjustment,
} from '@steady/task-sync/time-session'
import Minus from 'lucide-react-native/icons/minus'
import Plus from 'lucide-react-native/icons/plus'
import Settings2 from 'lucide-react-native/icons/settings-2'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { Platform, Text, useWindowDimensions, View } from 'react-native'
import { useCommand } from '@/shared/lib/use-command'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { IconButton } from '@/shared/ui/icon-button'
import { Sheet } from '@/shared/ui/sheet'
import { TextField } from '@/shared/ui/text-field'
import { spacing, typography, useColors } from '@/shared/ui/theme'
import { usePassedMs } from '../model/session-clock'

/**
 * Changes what is left of the work interval of a session, also on a pause; nothing in any other stage. The
 * sheet goes with its interval for good: the next one begins without it.
 */
export const TimeAdjustment = ({ session }: { session: Session }) => {
  const { data } = session
  if (!canAdjust(data)) return null
  return <Adjustment key={`${session.id} ${data.pomodoro?.interval}`} session={session} />
}

const Adjustment = ({ session }: { session: Session }) => {
  const [open, setOpen] = useState(false)
  return (
    <View style={{ marginVertical: -7 }}>
      <IconButton
        label="Изменить оставшееся время"
        icon={Settings2}
        testID="adjust-time"
        onPress={() => setOpen(true)}
      />
      {open && <AdjustmentSheet session={session} onClose={() => setOpen(false)} />}
    </View>
  )
}

const rangeProblem = `От −${mostAdjustment} до ${mostAdjustment} минут, не ноль.`

/** The minutes a text tells, with either sign of a minus; null for none the space takes. */
function minutesOf(text: string): number | null {
  const typed = text.trim().replace(/^[−–—]/, '-')
  const minutes = /^[+-]?\d+$/.test(typed) ? Number(typed) : NaN
  return isAdjustment(minutes) && minutes !== 0 ? minutes : null
}

const AdjustmentSheet = observer(function AdjustmentSheet({
  session,
  onClose,
}: {
  session: Session
  onClose: () => void
}) {
  const adjust = useCommand(
    async (minutes: number) => {
      if (!(await session.adjust(minutes))) throw new Error('The time is not changed')
    },
    { onDone: onClose },
  )
  const [text, setText] = useState(() => String(session.data.pomodoro?.adjustment ?? 0))
  const minutes = minutesOf(text)
  const stacked = useWindowDimensions().fontScale > 1.3
  /** A minute more or less than what is typed, over nothing at 0, which changes nothing. */
  function step(by: 1 | -1) {
    const next = (minutes ?? 0) + by
    setText(String(next === 0 ? by : next))
  }
  function apply() {
    if (minutes !== null) void adjust.run(minutes)
  }
  return (
    <Sheet title="Изменить остаток" testID="adjustment" onClose={onClose}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing['space-2'] }}>
        <IconButton
          label="Убавить минуту"
          icon={Minus}
          testID="less-time"
          disabled={minutes === -mostAdjustment}
          onPress={() => step(-1)}
        />
        <View style={{ flex: 1 }}>
          <TextField
            label="Приращение, минуты"
            labelHidden
            value={text}
            onChangeText={setText}
            error={minutes === null ? rangeProblem : undefined}
            // Both have a minus.
            keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric'}
            returnKeyType="done"
            maxLength={4}
            selectTextOnFocus
            testID="adjustment-minutes"
            onSubmitEditing={apply}
            style={{ textAlign: 'center', fontVariant: ['tabular-nums'] }}
          />
        </View>
        <IconButton
          label="Прибавить минуту"
          icon={Plus}
          testID="more-time"
          disabled={minutes === mostAdjustment}
          onPress={() => step(1)}
        />
      </View>
      {adjust.isFailed && <Alert>Не удалось изменить остаток. Повторите попытку.</Alert>}
      <View
        style={{
          flexDirection: stacked ? 'column' : 'row',
          alignItems: stacked ? 'flex-start' : 'center',
          justifyContent: 'space-between',
          gap: spacing['space-3'],
        }}
      >
        <AdjustedTime session={session} minutes={minutes} />
        <Action
          label="Применить"
          testID="apply-adjustment"
          disabled={minutes === null || adjust.isRunning}
          onPress={apply}
        />
      </View>
    </Sheet>
  )
})

/** What the time will be, going down with it: it alone is drawn each second. */
const AdjustedTime = ({ session, minutes }: { session: Session; minutes: number | null }) => {
  const colors = useColors()
  const passed = usePassedMs(session)
  const time = minutes === null ? '—' : adjustedTime(session.data, minutes, passed).text
  return (
    <Text
      testID="adjusted-time"
      style={{
        flexShrink: 1,
        color: colors['muted-foreground'],
        fontSize: typography.label.size,
        fontVariant: ['tabular-nums'],
      }}
    >
      {`Новый остаток: ${time}`}
    </Text>
  )
}
