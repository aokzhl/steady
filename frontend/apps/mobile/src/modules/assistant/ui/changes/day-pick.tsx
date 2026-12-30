import { observer } from 'mobx-react-lite'
import { useState, type ComponentProps } from 'react'
import { Keyboard } from 'react-native'
import { useSpace } from '@/modules/space'
import { ScheduleSheet } from '@/modules/task-schedule'
import { ValuePick } from '@/shared/ui/value-pick'

type DayPickProps = Omit<ComponentProps<typeof ScheduleSheet>, 'today' | 'onClose'> & {
  /** The day as the row tells it. */
  text: string
}

/** The day of a task in a card, which opens «Расписание». */
export const DayPick = observer(function DayPick({ text, ...sheet }: DayPickProps) {
  const { today } = useSpace()
  const [isOpen, setOpen] = useState(false)
  return (
    <>
      <ValuePick
        text={text}
        accessibilityLabel={`День: ${text}`}
        accessibilityHint="Открывает расписание"
        testID="schedule-pick"
        onPress={() => {
          Keyboard.dismiss()
          setOpen(true)
        }}
      />
      {isOpen && <ScheduleSheet {...sheet} today={today} onClose={() => setOpen(false)} />}
    </>
  )
})
