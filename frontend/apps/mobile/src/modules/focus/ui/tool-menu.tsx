import type { SessionTool } from '@steady/task-sync'
import type { LucideProps } from 'lucide-react-native'
import ArrowRight from 'lucide-react-native/icons/arrow-right'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import Clock3 from 'lucide-react-native/icons/clock-3'
import Play from 'lucide-react-native/icons/play'
import Settings2 from 'lucide-react-native/icons/settings-2'
import Timer from 'lucide-react-native/icons/timer'
import { timeToolsLabel } from '@steady/task-sync/task-row'
import { busyLabel, sessionTitle } from '@steady/task-sync/time-session'
import { useId, useRef, useState } from 'react'
import { View, type HostInstance } from 'react-native'
import { Action } from '@/shared/ui/action'
import { IconButton } from '@/shared/ui/icon-button'
import { dimensions, spacing } from '@/shared/ui/theme'
import { Alert } from '@/shared/ui/alert'
import {
  Menu,
  MenuAction,
  MenuItem,
  MenuNote,
  MenuSeparator,
  useMenuAnchor,
} from '@/shared/ui/menu'
import { startProblem, useStartSession } from '../model/session'
import { planOfNext, useTaskPlan } from '../model/task-plan'
import { FullFocus } from './full-focus'
import { overModules, useFocus } from './focus-provider'
import { PlanSheet } from './plan-sheet'

/** ▶ as the mockup draws it: filled with its colour. */
function FilledPlay(props: LucideProps) {
  return <Play {...props} fill={props.color ?? 'currentColor'} />
}

type ToolMenuProps = {
  title: string
  /** The occurrence of the task the tools start for, by its id. */
  occurrence: string
  /** Leaves the details the menu is in and goes on to another task; without it nothing is left. */
  onLeave?: (next: () => void) => void
}

/**
 * The time tools of a task: ▶ in its row or «Фокус ▾» in its details. Both open the mockup's
 * menu beside the button. The button itself knows nothing of the session, so the rows of a list stay as
 * they are when it changes.
 */
export function ToolMenu({
  variant,
  ...task
}: ToolMenuProps & {
  /** `compact` is ▶ alone, where the details have more buttons. */
  variant: 'row' | 'details' | 'compact'
}) {
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  const label = timeToolsLabel(task.title)
  // The details are over the modules, and their pomodoro opens over them.
  const own = useId()
  const place = variant === 'row' ? overModules : own
  const [configuring, setConfiguring] = useState(false)
  return (
    <>
      {variant === 'row' ? (
        <IconButton ref={trigger} label={label} icon={FilledPlay} subtle onPress={menu.show} />
      ) : variant === 'compact' ? (
        <IconButton
          ref={trigger}
          label={label}
          icon={FilledPlay}
          iconSize={dimensions['icon-small']}
          filled
          testID="details-focus"
          onPress={menu.show}
        />
      ) : (
        <Action
          ref={trigger}
          label="Фокус"
          accessibilityLabel={label}
          testID="details-focus"
          centered
          variant="secondary"
          icon={FilledPlay}
          trailingIcon={ChevronDown}
          onPress={menu.show}
        />
      )}
      {menu.open && (
        <Tools
          {...task}
          place={place}
          onConfigure={() => setConfiguring(true)}
          anchor={menu.anchor}
          onClose={menu.close}
        />
      )}
      {configuring && (
        <Launch occurrence={task.occurrence} place={place} onClose={() => setConfiguring(false)} />
      )}
      {variant !== 'row' && <FullFocus place={own} />}
    </>
  )
}

/**
 * The menu itself. While the space has a session it tells of which task, offers no tool and leads to
 * that task, unless the menu is in the details of it. A tool that did not start is told here.
 */
function Tools({
  occurrence,
  onLeave,
  place,
  anchor,
  onConfigure,
  onClose,
}: ToolMenuProps & {
  /** Where «Фокус» of a pomodoro opens, see `FullFocus`. */
  place: string
  anchor: ReturnType<typeof useMenuAnchor>['anchor']
  /** Opens «Настроить помодоро…». */
  onConfigure: () => void
  onClose: () => void
}) {
  const { owner, session, openTask, openFull } = useFocus()
  const start = useStartSession(owner)
  // The session that is being started here does not make its own menu busy.
  const busy = start.isPending ? null : session
  const working = busy?.owner?.occurrence ?? null
  const title = busy && sessionTitle(busy)
  function run(tool: SessionTool) {
    if (start.isPending) return
    start.mutate(
      { tool, occurrence },
      {
        onSuccess() {
          onClose()
          if (tool === 'pomodoro') openFull(place)
        },
      },
    )
  }
  return (
    <Menu anchor={anchor} label="Инструменты времени" width={busy ? 256 : 224} onClose={onClose}>
      {busy && title !== null && (
        <>
          <MenuNote strong={title}>{busyLabel(busy).slice(0, -title.length)}</MenuNote>
          <MenuSeparator />
        </>
      )}
      {busy ? (
        <MenuItem label="Помодоро" icon={Timer} />
      ) : (
        <MenuAction
          label="Помодоро"
          icon={Timer}
          testID="start-pomodoro"
          onPress={() => run('pomodoro')}
        />
      )}
      {busy ? (
        <MenuItem label="Настроить помодоро…" icon={Settings2} />
      ) : (
        <MenuAction
          label="Настроить помодоро…"
          icon={Settings2}
          testID="configure-pomodoro"
          onPress={() => {
            onClose()
            onConfigure()
          }}
        />
      )}
      <MenuSeparator />
      {busy ? (
        <MenuItem label="Секундомер" icon={Clock3} />
      ) : (
        <MenuAction
          label="Секундомер"
          icon={Clock3}
          testID="start-stopwatch"
          onPress={() => run('stopwatch')}
        />
      )}
      {!busy && start.isError && (
        <View style={{ padding: spacing['space-2'] }}>
          <Alert>{startProblem(start)}</Alert>
        </View>
      )}
      {working !== null && !(onLeave && working === occurrence) && (
        <>
          <MenuSeparator />
          <MenuAction
            label="К текущей задаче"
            icon={ArrowRight}
            testID="open-session-task"
            onPress={() => {
              onClose()
              const open = () => openTask(working)
              if (onLeave) onLeave(open)
              else open()
            }}
          />
        </>
      )}
    </Menu>
  )
}

/** «Настроить помодоро…»: starts a pomodoro of the task with settings for this time, or for the task too. */
function Launch({
  occurrence,
  place,
  onClose,
}: {
  occurrence: string
  place: string
  onClose: () => void
}) {
  const { owner, opening, settings, openFull } = useFocus()
  const start = useStartSession(owner)
  const task = useTaskPlan(owner, occurrence, opening)
  // The sheet begins with the settings the task has, so it waits until they are read.
  if (task === null) return null
  return (
    <PlanSheet
      launch
      plan={planOfNext(task, settings.plan)}
      title={task.title}
      onSave={async (plan, remember) => {
        await start.mutateAsync({ tool: 'pomodoro', occurrence, plan, remember })
        openFull(place)
      }}
      onClose={onClose}
    />
  )
}
