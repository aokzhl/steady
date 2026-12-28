import type { Session } from '@steady/stores'
import type { SessionAction } from '@steady/task-sync'
import { sessionActionLabels, sessionActions } from '@steady/task-sync/time-session'
import type { LucideIcon } from 'lucide-react-native'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import Coffee from 'lucide-react-native/icons/coffee'
import Pause from 'lucide-react-native/icons/pause'
import Play from 'lucide-react-native/icons/play'
import Square from 'lucide-react-native/icons/square'
import { observer } from 'mobx-react-lite'
import { useEffect, useRef } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { coming, going, makingRoom } from '@/shared/lib/motion'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { useCommand } from '@/shared/lib/use-command'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { typography, useColors } from '@/shared/ui/theme'

const icons: Record<SessionAction, LucideIcon> = {
  pause: Pause,
  resume: Play,
  startBreak: Play,
  startNextInterval: Play,
  takeBreak: Coffee,
  backToWork: Coffee,
  skipBreak: Coffee,
  stop: Square,
}

/**
 * What there is to do with a session, the main action first, and what went wrong with it. The buttons
 * change their places as it changes, so a tap right after that does nothing: it was meant for the button
 * that was there. Only «Стоп» right after «Пауза» works, as nothing goes on any more.
 */
export const SessionActions = observer(function SessionActions({
  session,
  panel = false,
}: {
  session: Session
  /** In the panel of the top bar, whose buttons stand at its start and have round ends. */
  panel?: boolean
}) {
  const { data } = session
  // «Стоп» may go right after «Пауза», which is still being written.
  const change = useCommand(
    async ({ session, to }: { session: Session; to: SessionAction }) => {
      if (!(await session.change(to))) throw new Error('The session is not changed')
    },
    { overlaps: true },
  )
  const buttons = useMovingRows()
  const actions = sessionActions(data)
  const shape = actions.join()
  const drawn = useRef(shape)
  useEffect(() => {
    if (drawn.current === shape) return
    drawn.current = shape
    buttons.moved()
  }, [shape, buttons])
  const paused = !data.running && !data.pomodoro?.waiting
  function run(to: SessionAction) {
    const send = async () => (await change.run({ session, to })) !== null
    void (to === 'stop' && paused ? send() : buttons.run(send))
  }
  return (
    <>
      {data.unsaved && <SaveError session={session} panel={panel} />}
      {/* A write that failed shows as an unsaved session, and is over with the next state of it. */}
      {change.failure?.input.session === session && !data.unsaved && (
        <Alert>Не удалось изменить сессию. Повторите попытку.</Alert>
      )}
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: panel ? 'flex-start' : 'center',
          gap: 5,
        }}
      >
        {actions.map((action, index) => (
          <Animated.View
            // The main one stays the same button, whatever it is called now.
            key={index === 0 && action !== 'stop' ? 'main' : action}
            layout={makingRoom}
            entering={coming}
            exiting={going}
          >
            <Action
              label={sessionActionLabels[action]}
              icon={icons[action]}
              variant={index === 0 && action !== 'stop' ? 'filled' : 'text'}
              pill={panel}
              // So «Начать отдых», «К работе» and «Стоп» stand in one row.
              room={index === 0 ? 'normal' : 'narrow'}
              // The main action pauses and goes on, whatever it is called now.
              testID={
                action === 'stop' ? 'stop-session' : index === 0 ? 'toggle-session' : 'change-stage'
              }
              onPress={() => run(action)}
            />
          </Animated.View>
        ))}
      </View>
    </>
  )
})

/** The session could not be written: it waits on a pause with all its time for «Повторить». */
const SaveError = observer(function SaveError({
  session,
  panel,
}: {
  session: Session
  panel: boolean
}) {
  const colors = useColors()
  const save = useCommand(() => session.save())
  const stacked = useWindowDimensions().fontScale > 1.3
  return (
    <View
      testID="save-error"
      style={{
        alignSelf: 'center',
        width: '100%',
        maxWidth: 330,
        flexDirection: stacked ? 'column' : 'row',
        alignItems: stacked ? 'flex-start' : 'center',
        gap: 8,
        paddingVertical: panel ? 6 : 8,
        paddingLeft: panel ? 10 : 12,
        paddingRight: panel ? 6 : 8,
        borderRadius: 13,
        backgroundColor: colors.destructive + '1F',
      }}
    >
      <View
        style={{
          flexGrow: 1,
          flexShrink: 1,
          flexBasis: stacked ? 'auto' : 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <CircleAlert size={15} color={colors.destructive} />
        <Text
          accessibilityRole="alert"
          style={{
            flex: 1,
            color: colors.destructive,
            fontSize: typography.label.size,
            lineHeight: typography.label.lineHeight,
            fontWeight: '500',
          }}
        >
          {panel
            ? 'Не удалось сохранить сессию'
            : 'Не удалось сохранить сессию. Повторите попытку.'}
        </Text>
      </View>
      <Action
        label="Повторить"
        variant="secondary"
        room="narrow"
        testID="save-session"
        centered={!stacked}
        disabled={save.isRunning}
        onPress={() => void save.run()}
      />
    </View>
  )
})
