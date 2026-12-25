import { useId, useRef, type ReactNode } from 'react'
import { Archive, ArrowRight, Palette, Pencil } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Project } from '@steady/stores'
import { activeSessionProblem, projectColorName, projectColors } from '@steady/task-sync/project'
import { useProjects, type NamePlace } from '@/modules/space'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { ProjectDot } from './project-dot'

/** Radix menus take only strings for the values of their items. */
const none = 'none'

/** What the session of a time tool means for the projects. */
export type ProjectSession = {
  /** The project the session is of, which stays out of the archive meanwhile; null for none. */
  project: string | null
  /** Opens the task of the session. */
  open: () => void
}

type ProjectMenuProps = {
  project: Project
  session: ProjectSession
  /** Where «Переименовать» opens the field. */
  place: NamePlace
  /** The project is in the archive now, and this menu is gone with its focus. */
  onArchived: () => void
  /** The button of the menu. */
  children: ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

/** «Переименовать», «Цвет» and «В архив» of a project. */
export const ProjectMenu = observer(function ProjectMenu({
  project,
  session,
  place,
  onArchived,
  children,
  ...menu
}: ProjectMenuProps) {
  const { names } = useProjects()
  /** The field takes the focus, so the menu does not give it back to its button. */
  const renaming = useRef(false)
  /** The task of the session takes the focus, not the button of the menu. */
  const leaving = useRef(false)
  const note = useId()
  const { id, name, color, revisions } = project
  const working = session.project === id
  return (
    <DropdownMenu {...menu}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="min-w-48"
        onCloseAutoFocus={(event) => {
          if (leaving.current) event.preventDefault()
          leaving.current = false
          if (!renaming.current) return
          event.preventDefault()
          renaming.current = false
          void names.start({ id, name, revision: revisions.name }, place)
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            renaming.current = true
          }}
        >
          <Pencil aria-hidden /> Переименовать
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Palette aria-hidden /> Цвет
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="project-palette min-w-44">
            <DropdownMenuRadioGroup
              value={color ?? none}
              onValueChange={(chosen) =>
                void project.setColor(
                  projectColors.find((offered) => (offered ?? none) === chosen) ?? null,
                )
              }
            >
              {projectColors.map((offered) => [
                offered === null && <DropdownMenuSeparator key="line" />,
                <DropdownMenuRadioItem key={offered ?? none} value={offered ?? none}>
                  <ProjectDot project={{ color: offered }} />
                  {projectColorName(offered)}
                </DropdownMenuRadioItem>,
              ])}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        {working && (
          <DropdownMenuLabel id={note} className="busy-note">
            {activeSessionProblem}
          </DropdownMenuLabel>
        )}
        <DropdownMenuItem
          // It stays focusable, so that why it is unavailable can be read.
          aria-disabled={working || undefined}
          aria-describedby={working ? note : undefined}
          onSelect={(event) => {
            if (working) return event.preventDefault()
            void project.archive().then((archived) => archived && onArchived())
          }}
        >
          <Archive aria-hidden /> В архив
        </DropdownMenuItem>
        {working && (
          <DropdownMenuItem
            onSelect={() => {
              leaving.current = true
              session.open()
            }}
          >
            <ArrowRight aria-hidden /> К текущей задаче
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
})
