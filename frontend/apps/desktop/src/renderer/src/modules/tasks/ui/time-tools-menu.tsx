import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ArrowRight, ChevronDown, Clock3, Play, Settings2, SkipForward, Timer } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { flushSync } from 'react-dom'
import { timeToolsLabel } from '@steady/task-sync/task-row'
import { isSessionAt, sessionSkipProblem, sessionTitle } from '@steady/task-sync/time-session'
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
import type { TimeTools as Tools } from '../model/time-tools'

type TimeToolsProps = {
  tools: Tools
  occurrence: string
  title: string
  /** «Пропустить неделю», which only an occurrence of a week has; `onClosed` tells where the focus goes. */
  skip?: { run: () => void; onClosed: (event: Event) => void } | null
}

/**
 * The time tools of a task: ▶ in its row, named after the task, or «Фокус ▾» in its details. A tool
 * starts for `occurrence`, a pomodoro also with settings chosen for it. While the space has a session, nothing
 * starts, and the menu leads to its task. `compact` leaves its icon alone in the details.
 */
export const TimeToolsMenu = ({
  variant,
  compact = false,
  ...menu
}: TimeToolsProps & { variant: 'row' | 'details'; compact?: boolean }) =>
  variant === 'row' ? <RowTools {...menu} /> : <DetailsTools {...menu} compact={compact} />

const DetailsTools = ({ compact, ...menu }: TimeToolsProps & { compact: boolean }) => {
  const button = useRef<HTMLButtonElement>(null)
  return (
    <ToolsMenu {...menu} button={button} align="start">
      <DropdownMenuTrigger asChild>
        <Button
          ref={button}
          type="button"
          variant="secondary"
          size={compact ? 'icon-sm' : 'sm'}
          aria-label={compact ? 'Фокус' : undefined}
        >
          <Play className="size-3.5 fill-current" />
          {!compact && (
            <>
              <span>Фокус</span>
              <ChevronDown className="size-3.5 text-muted-foreground" />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
    </ToolsMenu>
  )
}

/**
 * ▶ of a row. A list may have a thousand of them, and their menus and tooltips were most of what opening it
 * took: a row makes its own once the pointer or the focus comes to the button.
 */
const RowTools = (menu: TimeToolsProps) => {
  const [isNear, setIsNear] = useState(false)
  /** The button the menu comes with is another element, which takes the focus of the one before. */
  const hadFocus = useRef(false)
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!isNear || !hadFocus.current) return
    hadFocus.current = false
    button.current?.focus()
  }, [isNear])
  const look = {
    type: 'button',
    variant: 'ghost',
    size: 'icon-sm',
    'aria-label': timeToolsLabel(menu.title),
    className: 'shrink-0 text-muted-foreground',
    children: <Play className="size-3.5 fill-current" />,
  } as const
  if (!isNear)
    return (
      <Button
        {...look}
        aria-haspopup="menu"
        aria-expanded={false}
        // At once: a quick press must meet the button that opens the menu.
        onPointerEnter={() => flushSync(() => setIsNear(true))}
        onFocus={() => {
          hadFocus.current = true
          setIsNear(true)
        }}
      />
    )
  return (
    <ToolsMenu {...menu} button={button} align="end">
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button ref={button} {...look} />
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Инструменты времени</TooltipContent>
      </Tooltip>
    </ToolsMenu>
  )
}

/** The menu around its button. */
const ToolsMenu = ({
  tools,
  occurrence,
  title,
  skip = null,
  button,
  align,
  children,
}: TimeToolsProps & {
  button: RefObject<HTMLButtonElement | null>
  align: 'start' | 'end'
  children: ReactNode
}) => {
  /** The task of the session takes the focus, not the button of the menu. */
  const leaving = useRef(false)
  return (
    <DropdownMenu>
      {children}
      <DropdownMenuContent
        align={align}
        className="max-w-64 min-w-52"
        onCloseAutoFocus={(event) => {
          if (leaving.current) event.preventDefault()
          else skip?.onClosed(event)
          leaving.current = false
        }}
      >
        <TimeTools
          tools={tools}
          occurrence={occurrence}
          title={title}
          button={button}
          skip={skip && skip.run}
          onLeave={() => (leaving.current = true)}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The items of the open menu; a closed one does not follow the session. */
const TimeTools = observer(function TimeTools({
  tools,
  occurrence,
  title,
  button,
  skip,
  onLeave,
}: {
  tools: Tools
  occurrence: string
  title: string
  /** The button of the menu, which gets the focus back from the settings. */
  button: RefObject<HTMLButtonElement | null>
  skip: (() => void) | null
  /** The focus goes elsewhere than to the button. */
  onLeave: () => void
}) {
  const note = useId()
  const skipNote = useId()
  const session = tools.focus.session?.data ?? null
  const ofSession = isSessionAt(session, occurrence)
  // It stays focusable, so that why it is unavailable can be read.
  const unavailable = {
    'aria-disabled': true,
    'aria-describedby': note,
    onSelect: (event: Event) => event.preventDefault(),
  }
  const start = (tool: SessionTool) =>
    session ? unavailable : { onSelect: () => void tools.start(tool, occurrence) }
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
      <DropdownMenuItem
        {...(session
          ? unavailable
          : {
              onSelect() {
                onLeave()
                tools.configure({ occurrence, title, from: button.current })
              },
            })}
      >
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
              void tools.openSession()
            }}
          >
            <ArrowRight /> К текущей задаче
          </DropdownMenuItem>
        </>
      )}
      {skip && (
        <>
          <DropdownMenuSeparator />
          {ofSession && (
            <DropdownMenuLabel id={skipNote} className="busy-note">
              {sessionSkipProblem}
            </DropdownMenuLabel>
          )}
          <DropdownMenuItem
            {...(ofSession ? { ...unavailable, 'aria-describedby': skipNote } : { onSelect: skip })}
          >
            <SkipForward /> Пропустить неделю
          </DropdownMenuItem>
        </>
      )}
    </>
  )
})
