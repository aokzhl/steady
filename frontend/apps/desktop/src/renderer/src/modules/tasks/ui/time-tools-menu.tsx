import { Fragment, useId } from 'react'
import { ChevronDown, Clock3, Play, Settings2, Timer } from 'lucide-react'
import { timeToolsLabel } from '@steady/task-sync/task-row'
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

const tools = [
  { name: 'Помодоро', Icon: Timer },
  { name: 'Настроить помодоро…', Icon: Settings2 },
  { name: 'Секундомер', Icon: Clock3 },
]

/**
 * The time tools of a task: ▶ in its row, named after the task, or «Фокус ▾» in its details. Focus sessions come in a
 * later stage, so the menu shows its items as unavailable. They stay focusable for a screen
 * reader, which reads why they are unavailable.
 */
export function TimeToolsMenu({ title, variant }: { title: string; variant: 'row' | 'details' }) {
  const later = useId()
  const row = variant === 'row'
  const trigger = (
    <DropdownMenuTrigger asChild>
      <Button
        type="button"
        variant={row ? 'ghost' : 'secondary'}
        size={row ? 'icon-sm' : 'sm'}
        aria-label={row ? timeToolsLabel(title) : undefined}
        className={row ? 'shrink-0 text-muted-foreground' : undefined}
      >
        <Play className="size-3.5 fill-current" />
        {!row && (
          <>
            <span>Фокус</span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </>
        )}
      </Button>
    </DropdownMenuTrigger>
  )
  return (
    <DropdownMenu>
      {row ? (
        <Tooltip>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent>Инструменты времени</TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}
      <DropdownMenuContent align={row ? 'end' : 'start'} className="min-w-52">
        {tools.map(({ name, Icon }, index) => (
          <Fragment key={name}>
            {index === 2 && <DropdownMenuSeparator />}
            <DropdownMenuItem
              aria-disabled="true"
              aria-describedby={later}
              onSelect={(event) => event.preventDefault()}
            >
              <Icon /> {name}
            </DropdownMenuItem>
          </Fragment>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel id={later} className="text-xs font-normal text-muted-foreground">
          Появится позже
        </DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
