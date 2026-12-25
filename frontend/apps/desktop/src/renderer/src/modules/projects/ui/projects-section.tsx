import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, CircleAlert, Ellipsis, Plus, RotateCcw } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Project } from '@steady/stores'
import { projectDeliveryNote } from '@steady/task-sync/project'
import { useProjects } from '@/modules/space'
import { Button } from '@/shared/ui/button'
import { Fold, Rows } from '@/shared/ui/motion'
import { LostName, NameField, useTypedName } from '@/shared/ui/name-field'
import { ProjectDot } from './project-dot'
import { ProjectMenu, type ProjectSession } from './project-menu'

type ProjectsSectionProps = {
  session: ProjectSession
  /** The project whose list is open; null for a shared list. */
  current: string | null
  /** What marks it for assistive technologies: `page` while it is on screen, not the calendar. */
  mark: 'page' | 'true'
  onOpen: (project: string) => void
}

/**
 * What takes the focus once it shows: a project by its id, «＋» or «Архив проектов». A restored
 * project is waited for among the others: its archived row is there until the new list comes.
 */
type FocusTarget = { at: string; restored?: true }

/**
 * «Проекты» of the sidebar: every project with its open tasks and its menu, «＋» with the field for a
 * new one, and the archived ones folded at the end, each with «Восстановить».
 */
export const ProjectsSection = observer(function ProjectsSection({
  session,
  current,
  mark,
  onOpen,
}: ProjectsSectionProps) {
  const id = useId()
  const { active, archived, names } = useProjects()
  const { edit, lost } = useTypedName(names)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const section = useRef<HTMLElement>(null)
  const [focus, setFocus] = useState<FocusTarget | null>(null)
  // What had the focus went away with the change: it goes to where the project is now.
  useLayoutEffect(() => {
    if (focus === null) return
    const target = section.current?.querySelector<HTMLElement>(`[data-focus="${focus.at}"]`)
    if (!target || (focus.restored && target.closest('[data-archived]'))) return
    target.focus()
    setFocus(null)
  }, [focus, active, archived, edit])
  const naming = edit?.place === 'sidebar' ? edit : null
  const row = (project: Project) =>
    naming?.id === project.id ? (
      <NameField
        key={project.id}
        edit={naming}
        names={names}
        label="Название проекта"
        className="side-edit"
        onClosed={() => setFocus({ at: project.id })}
      >
        <ProjectDot project={project} />
      </NameField>
    ) : (
      <ProjectRow
        key={project.id}
        project={project}
        current={project.id === current ? mark : undefined}
        onOpen={onOpen}
        session={session}
        onArchived={() => setFocus({ at: 'archive' })}
        onRestored={() => setFocus({ at: project.id, restored: true })}
      />
    )
  return (
    <section ref={section} aria-labelledby={id} className="side-group">
      <div className="side-heading">
        <h2 id={id}>Проекты</h2>
        {naming?.id === null ? (
          <NameField
            edit={naming}
            names={names}
            label="Название нового проекта"
            placeholder="Название"
            className="side-heading-edit"
            onClosed={() => setFocus({ at: 'add' })}
          />
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="side-add"
            aria-label="Новый проект"
            title="Новый проект"
            data-focus="add"
            onClick={() => void names.start(null, 'sidebar')}
          >
            <Plus />
          </Button>
        )}
      </div>
      {lost && <LostName lost={lost} onDismiss={names.dismissLost} />}
      {active.map(row)}
      {archived.length > 0 && (
        <>
          <button
            type="button"
            className="side-link side-archive-toggle"
            aria-expanded={archiveOpen}
            data-focus="archive"
            onClick={() => setArchiveOpen(!archiveOpen)}
          >
            <ChevronRight aria-hidden />
            <span>Архив проектов</span>
            <small>{archived.length}</small>
          </button>
          <Rows of="archive">
            {archiveOpen && (
              <Fold id="archive">
                <div className="side-rows">{archived.map(row)}</div>
              </Fold>
            )}
          </Rows>
        </>
      )}
    </section>
  )
})

type ProjectRowProps = {
  project: Project
  current: ProjectsSectionProps['mark'] | undefined
  onOpen: (project: string) => void
  session: ProjectSession
  onArchived: () => void
  onRestored: () => void
}

/** A project with its menu, which a right click opens too, or in the archive with «Восстановить». */
const ProjectRow = observer(function ProjectRow({
  project,
  current,
  onOpen,
  session,
  onArchived,
  onRestored,
}: ProjectRowProps) {
  const id = useId()
  const [menu, setMenu] = useState(false)
  const { name, open, archived } = project
  const note = projectDeliveryNote(project.delivery)
  const counted = open > 0 && !archived
  const link: ReactNode = (
    <button
      type="button"
      className="side-link"
      aria-current={current}
      aria-labelledby={id + 'name'}
      aria-describedby={
        [counted && id + 'count', note && id + 'note'].filter(Boolean).join(' ') || undefined
      }
      data-focus={project.id}
      title={name}
      onClick={() => onOpen(project.id)}
    >
      <ProjectDot project={project} />
      <span id={id + 'name'}>{name}</span>
      {note && (
        <span id={id + 'note'} role="img" aria-label={note} title={note} className="side-problem">
          <CircleAlert aria-hidden />
        </span>
      )}
      {counted && <small id={id + 'count'}>{open}</small>}
    </button>
  )
  if (archived)
    return (
      <div className="side-row" data-archived="">
        {link}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="side-restore"
          aria-label={'Восстановить: ' + name}
          title="Восстановить"
          onClick={async () => {
            if (await project.restore()) onRestored()
          }}
        >
          <RotateCcw />
        </Button>
      </div>
    )
  return (
    <div
      className="side-row"
      onContextMenu={(event) => {
        event.preventDefault()
        setMenu(true)
      }}
    >
      {link}
      <ProjectMenu
        project={project}
        session={session}
        place="sidebar"
        onArchived={onArchived}
        open={menu}
        onOpenChange={setMenu}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="side-more"
          aria-label={'Меню проекта ' + name}
        >
          <Ellipsis />
        </Button>
      </ProjectMenu>
    </div>
  )
})
