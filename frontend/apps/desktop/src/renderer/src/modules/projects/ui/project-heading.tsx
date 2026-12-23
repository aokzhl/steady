import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { Archive, Ellipsis, RotateCcw } from 'lucide-react'
import type { ProjectListItem } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { NameField, useTypedName } from '@/shared/ui/name-field'
import type { OpenProjects } from '../model/projects'
import { ProjectDot } from './project-dot'
import { ProjectMenu } from './project-menu'

type OpenedProjectProps = { project: ProjectListItem; projects: OpenProjects }

/** The caption and the name of the opened project over its list; the name is changed in place. */
export function ProjectHeading({
  project,
  projects,
  narrowed,
  menu,
}: OpenedProjectProps & {
  /** What narrows its list, after its name. */
  narrowed: ReactNode
  /** The button of its menu, which takes the focus after a rename. */
  menu: RefObject<HTMLButtonElement | null>
}) {
  const { names } = projects
  const { edit } = useTypedName(names)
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
}

/** «⋯» of the opened project beside its name. */
export function ProjectHeadingMenu({
  project,
  projects,
  menu,
  onArchived,
}: OpenedProjectProps & {
  menu: RefObject<HTMLButtonElement | null>
  onArchived: () => void
}) {
  return (
    <ProjectMenu project={project} projects={projects} place="heading" onArchived={onArchived}>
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
}

/**
 * Over the list of an archived project: what the archive means, and the way back. With `takesFocus`
 * «Восстановить» takes the focus, as after the menu that archived the project, and tells it.
 */
export function ArchiveBanner({
  project,
  projects,
  takesFocus,
  onFocused,
  onRestored,
}: OpenedProjectProps & {
  takesFocus: boolean
  onFocused: () => void
  onRestored: () => void
}) {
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
        onClick={() =>
          void projects.restore(project.id).then((restored) => restored && onRestored())
        }
      >
        <RotateCcw /> Восстановить
      </Button>
    </div>
  )
}
