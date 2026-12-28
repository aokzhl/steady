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
import { observer } from 'mobx-react-lite'
import { useRef } from 'react'
import { View, type HostInstance } from 'react-native'
import { useCommand } from '@/shared/lib/use-command'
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
import { overModules } from '../model/open-focus'
import { useFocus } from './focus-provider'

/** ▶ as the mockup draws it: filled with its colour. */
function FilledPlay(props: LucideProps) {
  return <Play {...props} fill={props.color ?? 'currentColor'} />
}

type ToolMenuProps = {
  title: string
  /** The occurrence of the task the tools start for, by its id. */
  occurrence: string
  /** Where «Фокус» and the settings open, see `FocusOver`: the details have a place of their own. */
  place?: string
  /** Leaves the details the menu is in and goes on to another task; without it nothing is left. */
  onLeave?: (next: () => void) => void
}

/**
 * The time tools of a task: ▶ in its row or «Фокус ▾» in its details. Both open the mockup's
 * menu beside the button. The button itself knows nothing of the session, so the rows of a list stay as
 * they are when it changes.
 */
export const ToolMenu = ({
  variant,
  ...task
}: ToolMenuProps & {
  /** `compact` is ▶ alone, where the details have more buttons. */
  variant: 'row' | 'details' | 'compact'
}) => {
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  const label = timeToolsLabel(task.title)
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
      {menu.open && <Tools {...task} anchor={menu.anchor} onClose={menu.close} />}
    </>
  )
}

/**
 * The menu itself. While the space has a session it tells of which task, offers no tool and leads to
 * that task, unless the menu is in the details of it. A tool that did not start is told here.
 */
const Tools = observer(function Tools({
  occurrence,
  onLeave,
  place = overModules,
  anchor,
  onClose,
}: ToolMenuProps & {
  anchor: ReturnType<typeof useMenuAnchor>['anchor']
  onClose: () => void
}) {
  const focus = useFocus()
  const { store, settings } = focus
  /** Why the tool did not start; null once it runs. */
  const start = useCommand(async (tool: SessionTool) => store?.start(tool, occurrence) ?? null, {
    onDone(problem, tool) {
      if (problem !== null) return
      onClose()
      if (tool === 'pomodoro') focus.openFull(place)
    },
  })
  // The session that is being started here does not make its own menu busy.
  const busy = start.isRunning ? null : (focus.session?.data ?? null)
  const working = busy?.owner?.occurrence ?? null
  const title = busy && sessionTitle(busy)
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
          onPress={() => void start.run('pomodoro')}
        />
      )}
      {busy || settings === null ? (
        <MenuItem
          label="Настроить помодоро…"
          icon={Settings2}
          {...(!busy && focus.areSettingsUnreadable ? { caption: 'Параметры не прочитаны' } : {})}
        />
      ) : (
        <MenuAction
          label="Настроить помодоро…"
          icon={Settings2}
          testID="configure-pomodoro"
          onPress={() => {
            onClose()
            focus.configure(place, occurrence)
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
          onPress={() => void start.run('stopwatch')}
        />
      )}
      {!busy && start.result && (
        <View style={{ padding: spacing['space-2'] }}>
          <Alert>{start.result}</Alert>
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
              const open = () => focus.openTask(working)
              if (onLeave) onLeave(open)
              else open()
            }}
          />
        </>
      )}
    </Menu>
  )
})
