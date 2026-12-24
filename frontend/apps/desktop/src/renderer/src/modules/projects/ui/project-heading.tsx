import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { Archive, Ellipsis, RotateCcw } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useProjects } from '@/modules/space'
import { Button } from '@/shared/ui/button'
import { NameField, useTypedName } from '@/shared/ui/name-field'
import { ProjectDot } from './project-dot'
import { ProjectMenu, type ProjectSession } from './project-menu'

/** The project whose list is open, by its id. */
type OpenedProjectProps = { project: string }

/** The caption and the name of the opened project over its list; the name is changed in place. */
export const ProjectHeading = observer(function ProjectHeading({
  project: id,
  narrowed,
  menu,
}: OpenedProjectProps & {
  /** What narrows its list, after its name. */
  narrowed: ReactNode
  /** The button of its menu, which takes the focus after a rename. */
  menu: RefObject<HTMLButtonElement | null>
}) {
  const projects = useProjects()
  const { names } = projects
  const { edit } = useTypedName(names)
  const project = projects.find(id)
  if (!project) return null
  const naming = edit?.place === 'heading' && edit.id === project.id ? edit : null
  return (
    <>
      <p className="meta-line project-caption">
        <ProjectDot project={project} />
        {project.archived ? 'Проект · в архиве' : 'Проект'}
      </p>
      {naming ? (
        <NameField
          edit={naming}
          names={names}
          label="Название проекта"
          className="heading-rename"
          onClosed={() => menu.current?.focus()}
        />
      ) : (
        <h1>
          {project.name}
          {narrowed}
        </h1>
      )}
    </>
  )
})

/** «⋯» of the opened project beside its name. */
export const ProjectHeadingMenu = observer(function ProjectHeadingMenu({
  project: id,
  session,
  menu,
  onArchived,
}: OpenedProjectProps & {
  session: ProjectSession
  menu: RefObject<HTMLButtonElement | null>
  onArchived: () => void
}) {
  const project = useProjects().find(id)
  if (!project) return null
  return (
    <ProjectMenu project={project} session={session} place="heading" onArchived={onArchived}>
      <Button
        ref={menu}
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={'Меню проекта ' + project.name}
      >
        <Ellipsis />
      </Button>
    </ProjectMenu>
  )
})

/**
 * Over the list of an archived project: what the archive means, and the way back. With `takesFocus`
 * «Восстановить» takes the focus, as after the menu that archived the project, and tells it.
 */
export const ArchiveBanner = ({
  project,
  takesFocus,
  onFocused,
  onRestored,
}: OpenedProjectProps & {
  takesFocus: boolean
  onFocused: () => void
  onRestored: () => void
}) => {
  const projects = useProjects()
  const restore = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!takesFocus) return
    restore.current?.focus()
    onFocused()
  }, [takesFocus, onFocused])
  return (
    <div className="archive-banner" role="note">
      <Archive aria-hidden />
      <span>
        Проект в архиве. Задачи доступны только для просмотра и не попадают в общие списки и
        календарь.
      </span>
      <Button
        ref={restore}
        type="button"
        size="xs"
        variant="secondary"
        onClick={async () => {
          if (await projects.find(project)?.restore()) onRestored()
        }}
      >
        <RotateCcw /> Восстановить
      </Button>
    </div>
  )
}
