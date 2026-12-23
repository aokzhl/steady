import { useId, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, Clock3, Play, Settings2, SkipForward, Timer } from 'lucide-react'
import { timeToolsLabel } from '@steady/task-sync/task-row'
import { sessionTitle } from '@steady/task-sync/time-session'
import { PomodoroLauncher } from '@/modules/focus'
import type { SessionTool } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { useTasks } from './tasks-provider'

/**
 * The time tools of a task: ▶ in its row, named after the task, or «Фокус ▾» in its details. A tool
 * starts for `occurrence`, a pomodoro also with settings chosen for it. While the space has a session, nothing
 * starts, and the menu leads to its task. `compact` leaves its icon alone in the details.
 */
export function TimeToolsMenu({
  occurrence,
  title,
  variant,
  compact = false,
  skip = null,
}: {
  occurrence: string
  title: string
  variant: 'row' | 'details'
  compact?: boolean
  /** «Пропустить неделю», which only an occurrence of a week has; `onClosed` tells where the focus goes. */
  skip?: { run: () => void; onClosed: (event: Event) => void } | null
}) {
  /** The task of the session takes the focus, not the button of the menu. */
  const leaving = useRef(false)
  const button = useRef<HTMLButtonElement>(null)
  const [configuring, setConfiguring] = useState(false)
  const { space } = useTasks()
  const row = variant === 'row'
  const trigger = (
    <DropdownMenuTrigger asChild>
      <Button
        ref={button}
        type="button"
        variant={row ? 'ghost' : 'secondary'}
        size={row || compact ? 'icon-sm' : 'sm'}
        aria-label={row ? timeToolsLabel(title) : compact ? 'Фокус' : undefined}
        className={row ? 'shrink-0 text-muted-foreground' : undefined}
      >
        <Play className="size-3.5 fill-current" />
        {!row && !compact && (
          <>
            <span>Фокус</span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </>
        )}
      </Button>
    </DropdownMenuTrigger>
  )
  return (
    <>
      <DropdownMenu>
        {row ? (
          <Tooltip>
            <TooltipTrigger asChild>{trigger}</TooltipTrigger>
            <TooltipContent>Инструменты времени</TooltipContent>
          </Tooltip>
        ) : (
          trigger
        )}
        <DropdownMenuContent
          align={row ? 'end' : 'start'}
          className="max-w-64 min-w-52"
          onCloseAutoFocus={(event) => {
            if (leaving.current) event.preventDefault()
            else skip?.onClosed(event)
            leaving.current = false
          }}
        >
          <TimeTools
            occurrence={occurrence}
            onLeave={() => (leaving.current = true)}
            onConfigure={() => {
              // The dialog has the focus from here on.
              leaving.current = true
              setConfiguring(true)
            }}
          />
          {skip && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={skip.run}>
                <SkipForward /> Пропустить неделю
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {configuring && space && (
        <PomodoroLauncher
          scope={space.scope}
          opening={space.opening}
          occurrence={occurrence}
          title={title}
          onStart={(launch) => space.launchPomodoro(occurrence, launch)}
          onClose={() => setConfiguring(false)}
          returnFocus={() => button.current}
        />
      )}
    </>
  )
}

/** The items of the open menu; a closed one does not follow the session. */
function TimeTools({
  occurrence,
  onLeave,
  onConfigure,
}: {
  occurrence: string
  onLeave: () => void
  onConfigure: () => void
}) {
  const note = useId()
  const { space } = useTasks()
  if (!space) return null
  const session = space.focus.shown?.session ?? null
  // It stays focusable, so that why it is unavailable can be read.
  const unavailable = {
    'aria-disabled': true,
    'aria-describedby': note,
    onSelect: (event: Event) => event.preventDefault(),
  }
  const start = (tool: SessionTool) =>
    session ? unavailable : { onSelect: () => void space.startTool(tool, occurrence) }
  return (
    <>
      {session && (
        <>
          <DropdownMenuLabel id={note} className="busy-note">
            Уже идёт сессия: <strong>{sessionTitle(session)}</strong>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuItem {...start('pomodoro')}>
        <Timer /> Помодоро
      </DropdownMenuItem>
      <DropdownMenuItem {...(session ? unavailable : { onSelect: onConfigure })}>
        <Settings2 /> Настроить помодоро…
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem {...start('stopwatch')}>
        <Clock3 /> Секундомер
      </DropdownMenuItem>
      {session?.owner && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              onLeave()
              space.openSession()
            }}
          >
            <ArrowRight /> К текущей задаче
          </DropdownMenuItem>
        </>
      )}
    </>
  )
}
