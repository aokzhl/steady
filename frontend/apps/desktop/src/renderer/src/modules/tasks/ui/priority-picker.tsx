import { Flag } from 'lucide-react'
import {
  priorityFlagLabel,
  priorityLabel,
  priorityToken,
  taskPriorities,
} from '@steady/task-sync/task-priority'
import type { TaskPriority } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'

/** The flag of a priority in its colour; what it stands for is told beside it. */
export function PriorityFlag({ priority }: { priority: TaskPriority | null }) {
  const token = priorityToken(priority)
  return (
    <Flag
      aria-hidden
      className="size-4"
      style={{
        color: `var(--${token ?? 'muted-foreground'})`,
        fill: token ? 'color-mix(in srgb, currentColor 23%, transparent)' : 'none',
      }}
    />
  )
}

/** Radix menus take only strings for the values of their items. */
const none = 'none'

/** The flag of the details and the new task, which opens the menu of the six priorities. */
export function PriorityPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: TaskPriority | null
  onChange: (value: TaskPriority | null) => void
  disabled?: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label={priorityFlagLabel(value)}
          title={priorityLabel(value)}
          disabled={disabled}
        >
          <PriorityFlag priority={value} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-46">
        <DropdownMenuRadioGroup
          value={value ?? none}
          onValueChange={(chosen) =>
            onChange(taskPriorities.find((priority) => (priority ?? none) === chosen) ?? null)
          }
        >
          {taskPriorities.map((priority) => (
            <DropdownMenuRadioItem key={priority ?? none} value={priority ?? none}>
              <PriorityFlag priority={priority} />
              {priorityLabel(priority)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
