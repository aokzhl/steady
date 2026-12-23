import type { SessionTool, ViewState } from '@steady/task-sync'
import { sessionTitle } from '@steady/task-sync/time-session'
import { firstView } from '@steady/task-sync/view-state'
import Play from 'lucide-react-native/icons/play'
import { useEffect, useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { useLastPlace } from '@/modules/task-space'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { ScreenContent, ScreenHeading } from '@/shared/ui/screen'
import { Select } from '@/shared/ui/select'
import { useColors } from '@/shared/ui/theme'
import { useOpenTasksToStart } from '../model/open-tasks'
import { startProblem, useStartSession, type ShownSession } from '../model/session'
import { CycleReset } from './cycle-reset'
import { IdleDial, SessionDial } from './dial'
import { FocusDay } from './focus-day'
import { useFocus } from './focus-provider'
import { SessionActions } from './session-actions'
import { TimeAdjustment } from './time-adjustment'
import { ToolTabs } from './tool-tabs'

type Place = Pick<ViewState, 'focusTool'>
const placeOf = ({ focusTool }: ViewState): Place => ({ focusTool })
const first = placeOf(firstView)

/**
 * «Фокус»: starts a tool for a task or without one, shows the session of the space and what the tools
 * counted. `space` is null while there are no tasks to show, which `children` tells about; `covered` is how
 * high the bar of the modules stands over it.
 */
export function FocusScreen({
  space,
  today,
  covered,
  children,
}: {
  space: { owner: string; opening: number; retry: () => void } | null
  today: string
  covered: number
  children?: ReactNode
}) {
  return (
    <ScreenContent covered={covered}>
      <ScreenHeading title="Фокус" centred />
      {children}
      {space && <Focus key={space.owner} {...space} today={today} />}
    </ScreenContent>
  )
}

function Focus({
  owner,
  opening,
  retry,
  today,
}: {
  owner: string
  opening: number
  retry: () => void
  today: string
}) {
  const { session } = useFocus()
  const { place, keep, restore } = useLastPlace(owner, placeOf, first)
  // The file could not be read before it was opened anew.
  useEffect(() => void restore(), [restore, opening])
  if (place === null) return null
  return (
    <>
      <View style={{ alignItems: 'center', gap: 15, paddingBottom: 6 }}>
        <ToolTabs
          value={session?.tool ?? place.focusTool}
          locked={session !== null}
          onChange={(focusTool) => keep({ focusTool })}
        />
        {session ? (
          <Running session={session} />
        ) : (
          <Start tool={place.focusTool} today={today} opening={opening} />
        )}
      </View>
      <FocusDay owner={owner} today={today} opening={opening} onRetry={retry} />
    </>
  )
}

function Running({ session }: { session: ShownSession }) {
  const colors = useColors()
  const { pomodoro } = session
  return (
    <>
      <SessionDial session={session} width={244} />
      <TimeAdjustment key={session.id} session={session} />
      {pomodoro?.stage === 'work' && pomodoro.plan.intervals > 1 && (
        <CycleReset plan={pomodoro.plan} />
      )}
      <Text
        testID="focus-owner"
        numberOfLines={2}
        style={{ maxWidth: 330, textAlign: 'center', color: colors.foreground, fontSize: 15 }}
      >
        {sessionTitle(session)}
      </Text>
      <SessionActions session={session} />
    </>
  )
}

function Start({ tool, today, opening }: { tool: SessionTool; today: string; opening: number }) {
  const { owner, known, settings } = useFocus()
  const tasks = useOpenTasksToStart(owner, today, opening)
  const [chosen, setChosen] = useState<string | null>(null)
  const start = useStartSession(owner)
  // A task that was done or deleted meanwhile is not there any more.
  const task = tasks.find(({ occurrence }) => occurrence === chosen) ?? null
  const { plan } = settings
  return (
    <>
      <IdleDial plan={tool === 'pomodoro' ? plan : null} />
      {tool === 'pomodoro' && plan.intervals > 1 && <CycleReset plan={plan} />}
      <View style={{ width: '100%', maxWidth: 260 }}>
        <Select
          label="Задача для фокуса"
          hint="Открывает список задач"
          value={task?.occurrence ?? null}
          valueText={task?.title ?? 'Без задачи'}
          choices={[
            { value: null, label: 'Без задачи' },
            ...tasks.map(({ occurrence, title }) => ({ value: occurrence, label: title })),
          ]}
          testID="focus-task"
          onChange={setChosen}
        />
      </View>
      {start.isError && <Alert>{startProblem(start)}</Alert>}
      <Action
        label="Начать"
        icon={Play}
        centered
        testID="start-session"
        disabled={!known || start.isPending}
        onPress={() => start.mutate({ tool, occurrence: task?.occurrence ?? null })}
      />
    </>
  )
}
