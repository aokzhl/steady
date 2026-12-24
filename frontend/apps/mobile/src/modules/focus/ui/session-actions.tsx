import type { SessionAction } from '@steady/task-sync'
import { sessionActionLabels, sessionActions } from '@steady/task-sync/time-session'
import type { LucideIcon } from 'lucide-react-native'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import Coffee from 'lucide-react-native/icons/coffee'
import Pause from 'lucide-react-native/icons/pause'
import Play from 'lucide-react-native/icons/play'
import Square from 'lucide-react-native/icons/square'
import { useEffect, useRef } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { coming, going, makingRoom } from '@/shared/lib/motion'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { typography, useColors } from '@/shared/ui/theme'
import { useChangeSession, useSaveSession, type ShownSession } from '../model/session'
import { useFocus } from './focus-provider'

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
export function SessionActions({
  session,
  panel = false,
}: {
  session: ShownSession
  /** In the panel of the top bar, whose buttons stand at its start and have round ends. */
  panel?: boolean
}) {
  const { owner } = useFocus()
  const change = useChangeSession(owner)
  const buttons = useMovingRows()
  const actions = sessionActions(session)
  const shape = actions.join()
  const drawn = useRef(shape)
  useEffect(() => {
    if (drawn.current === shape) return
    drawn.current = shape
    buttons.moved()
  }, [shape, buttons])
  const paused = !session.running && !session.pomodoro?.waiting
  function run(to: SessionAction) {
    if (to === 'stop' && paused) return change.mutate({ session, to })
    void buttons.run(() =>
      change.mutateAsync({ session, to }).then(
        () => true,
        () => false,
      ),
    )
  }
  return (
    <>
      {session.unsaved && <SaveError panel={panel} />}
      {/* A write that failed shows as an unsaved session, and is over with the next state of it. */}
      {change.isError && !session.unsaved && change.variables.session === session && (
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
}

/** The session could not be written: it waits on a pause with all its time for «Повторить». */
function SaveError({ panel }: { panel: boolean }) {
  const colors = useColors()
  const { owner } = useFocus()
  const save = useSaveSession(owner)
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
        disabled={save.isPending}
        onPress={() => save.mutate()}
      />
    </View>
  )
}
