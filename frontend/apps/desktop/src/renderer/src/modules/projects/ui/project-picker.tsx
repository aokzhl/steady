import { useId } from 'react'
import { ChevronDown, Folder } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { projectLabel } from '@steady/task-sync/project'
import type { TaskProject } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { ProjectDot } from './project-dot'

/** Radix menus take only strings for the values of their items. */
const inbox = 'inbox'

type ProjectPickerProps = {
  /** The chosen project; null is «Входящие». An archived one shows as such and is not offered. */
  value: TaskProject | null
  /** The projects to choose from. */
  offered: readonly TaskProject[]
  onChange: (project: TaskProject | null) => void
  disabled?: boolean
}

/** «Проект» of the details and the new task: «Входящие» and the projects with their dots. */
export const ProjectPicker = observer(function ProjectPicker({
  value,
  offered,
  onChange,
  disabled = false,
}: ProjectPickerProps) {
  const id = useId()
  return (
    <div className="detail-project">
      <span id={id}>
        <Folder aria-hidden /> Проект
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            id={id + 'value'}
            aria-labelledby={`${id} ${id}value`}
            className="project-value"
            disabled={disabled}
          >
            {value ? <ProjectDot project={value} /> : <Folder aria-hidden />}
            <span>{value ? projectLabel(value) : 'Входящие'}</span>
            <ChevronDown aria-hidden className="ml-auto opacity-50" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-(--radix-dropdown-menu-trigger-width)">
          <DropdownMenuRadioGroup
            value={value?.id ?? inbox}
            onValueChange={(chosen) =>
              onChange(offered.find((project) => project.id === chosen) ?? null)
            }
          >
            <DropdownMenuRadioItem mark="check" value={inbox}>
              <Folder aria-hidden className="text-muted-foreground" /> Входящие
            </DropdownMenuRadioItem>
            {offered.map((project) => (
              <DropdownMenuRadioItem key={project.id} mark="check" value={project.id}>
                <ProjectDot project={project} />
                <span className="truncate">{project.name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
})
