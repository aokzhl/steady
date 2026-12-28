import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { isOfWeek } from '@steady/task-sync/series'
import { isSessionAt } from '@steady/task-sync/time-session'
import Check from 'lucide-react-native/icons/check'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import SkipForward from 'lucide-react-native/icons/skip-forward'
import Trash from 'lucide-react-native/icons/trash-2'
import Undo2 from 'lucide-react-native/icons/undo-2'
import { observer } from 'mobx-react-lite'
import { Text, View } from 'react-native'
import { ToolMenu, useFocus } from '@/modules/focus'
import { Action, type ActionProps } from '@/shared/ui/action'
import { FittedRow } from '@/shared/ui/fitted-row'
import { IconButton } from '@/shared/ui/icon-button'
import { dimensions, spacing, typography, useColors } from '@/shared/ui/theme'
import type { TaskSheet } from '../model/task-sheet'

const skipBlocked = 'Пропустить неделю нельзя: идёт её сессия. Сначала нажмите «Стоп».'

/** «Пропущено» of a week in the place of «Выполнить». */
const SkippedMark = ({ icon, room }: { icon: boolean; room: 'narrow' | 'least' }) => {
  const colors = useColors()
  return (
    <View
      accessible
      accessibilityLabel="Пропущено"
      testID="skipped"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: spacing[room === 'narrow' ? 'space-2' : 'space-1'],
      }}
    >
      {icon && <SkipForward size={dimensions['icon-small']} color={colors['muted-foreground']} />}
      <Text style={{ color: colors['muted-foreground'], fontSize: typography.body.size + 1 }}>
        Пропущено
      </Text>
    </View>
  )
}

type ActionsProps = {
  sheet: TaskSheet
  /** Where the tools of this task open. */
  place: string
}

/** The actions under the details of a task that takes changes. */
export const DetailsActions = observer(function DetailsActions({ sheet, place }: ActionsProps) {
  const colors = useColors()
  const session = useFocus().session?.data ?? null
  const { occurrence, parent, deliveries } = sheet
  const { id, completed, skipped } = occurrence
  /** Until the user can choose between the local and Focus's mark, or skip, it stays. */
  const markFixed = awaitsChoice(deliveries?.completed ?? occurrence.delivery)
  const isWeek = isOfWeek(occurrence)
  /** The week has the session, or a subtask of it: it is not skipped until «Стоп». */
  const working = isWeek && !skipped && isSessionAt(session, id)
  const completeButton = ({
    room = 'normal',
    icons = true,
  }: { room?: ActionProps['room']; icons?: boolean } = {}) => (
    <Action
      label={completed ? 'Выполнено' : 'Выполнить'}
      variant="text"
      centered
      room={room}
      testID="complete-task"
      {...(icons ? { icon: Check } : {})}
      disabled={markFixed}
      onPress={() => void sheet.toggleMark()}
    />
  )
  const toolMenu = (variant: 'compact' | 'details') => (
    <ToolMenu
      title={occurrence.task.title}
      occurrence={id}
      variant={variant}
      place={place}
      onLeave={(next) => void sheet.close(() => sheet.owner.leave(next))}
    />
  )
  const deleteButton = (
    <IconButton
      label={parent ? 'Удалить подзадачу' : 'Удалить задачу'}
      icon={Trash}
      subtle
      iconSize={dimensions['icon-small']}
      testID="delete-task"
      disabled={sheet.remove.isRunning || sheet.discard.isRunning}
      onPress={() => sheet.askToDelete(session)}
    />
  )
  return (
    <>
      {isWeek ? (
        // Without this it would take two lines on a narrow phone.
        <FittedRow
          levels={2}
          contentKey={skipped ? 'skipped' : completed ? 'completed' : 'open'}
          end={deleteButton}
        >
          {(level) => {
            const room = level === 0 ? 'narrow' : 'least'
            const icons = level < 2
            return (
              <>
                {toolMenu('compact')}
                {skipped ? (
                  <SkippedMark icon={icons} room={room} />
                ) : (
                  completeButton({ room, icons })
                )}
                {!completed && (
                  <Action
                    label={skipped ? 'Вернуть' : 'Пропустить'}
                    accessibilityLabel={skipped ? 'Вернуть пропущенную неделю' : 'Пропустить'}
                    variant="text"
                    centered
                    room={room}
                    testID="skip-task"
                    {...(icons ? { icon: skipped ? Undo2 : SkipForward } : {})}
                    disabled={markFixed || working}
                    accessibilityHint={working ? skipBlocked : undefined}
                    onPress={sheet.toggleSkip}
                  />
                )}
              </>
            )
          }}
        </FittedRow>
      ) : (
        <>
          {toolMenu('details')}
          {completeButton()}
          <View style={{ marginLeft: 'auto' }}>{deleteButton}</View>
        </>
      )}
      {working && (
        <Text
          testID="skip-blocked"
          style={{
            width: '100%',
            color: colors['muted-foreground'],
            fontSize: typography.caption.size,
            lineHeight: typography.caption.lineHeight,
          }}
        >
          {skipBlocked}
        </Text>
      )}
    </>
  )
})

/** «Восстановить» of a deleted task, in place of the other actions. */
export const RestoreAction = observer(function RestoreAction({ sheet }: { sheet: TaskSheet }) {
  return (
    <Action
      label="Восстановить"
      icon={RotateCcw}
      testID="restore-details"
      disabled={sheet.commands.restore.isRunning}
      onPress={() => void sheet.bringBack()}
    />
  )
})
