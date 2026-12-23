import type { ProjectListItem } from '@steady/task-sync'
import { projectDeliveryNote } from '@steady/task-sync/project'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import Plus from 'lucide-react-native/icons/plus'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import { useRef, useState } from 'react'
import { useWindowDimensions, View, type HostInstance } from 'react-native'
import { useNamedAt } from '@/shared/lib/typed-name'
import { Alert } from '@/shared/ui/alert'
import { DrawerHeading, DrawerItem } from '@/shared/ui/drawer'
import { IconButton } from '@/shared/ui/icon-button'
import { useMenuAnchor } from '@/shared/ui/menu'
import { LostName, NameField } from '@/shared/ui/name-field'
import { spacing, touchTarget } from '@/shared/ui/theme'
import type { Projects } from '../model/projects'
import { ProjectDot } from './project-dot'
import { ProjectMenu, projectMenuLabel } from './project-menu'

/** A project in the drawer: its dot, name and open tasks; a long press opens its menu. */
function ProjectItem({
  project,
  projects,
  selected,
  onOpen,
  onLeave,
}: {
  project: ProjectListItem
  projects: Projects
  selected: boolean
  onOpen: () => void
  onLeave: () => void
}) {
  const row = useRef<HostInstance>(null)
  const menu = useMenuAnchor(row)
  const { names } = projects
  if (useNamedAt(names, 'drawer') === project.id)
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing['space-2'],
          paddingLeft: spacing['space-3'],
          paddingRight: spacing['space-1'],
        }}
      >
        <ProjectDot color={project.color} />
        <NameField
          names={names}
          id={project.id}
          place="drawer"
          label="Название проекта"
          height={36}
        />
      </View>
    )
  return (
    <>
      <DrawerItem
        ref={row}
        label={project.name}
        glyph={<ProjectDot color={project.color} />}
        // The tasks of the archive wait for nobody.
        count={project.archived ? 0 : project.open}
        countLabel="открытых"
        selected={selected}
        problem={projectDeliveryNote(project.delivery)}
        testID="project"
        onPress={onOpen}
        {...(project.archived
          ? {
              end: (
                <IconButton
                  label={'Восстановить: ' + project.name}
                  icon={RotateCcw}
                  subtle
                  testID="restore-project"
                  disabled={projects.restoring}
                  onPress={() => void projects.restore(project.id)}
                />
              ),
            }
          : { menu: { label: projectMenuLabel(project), open: menu.open, show: menu.show } })}
      />
      {menu.open && (
        <ProjectMenu
          project={project}
          anchor={menu.anchor}
          projects={projects}
          onRename={() => void names.begin(project, 'drawer')}
          onLeave={onLeave}
          onClose={menu.close}
        />
      )}
    </>
  )
}

/** «Проекты» with «＋», and «Архив проектов» at their end once there is one. */
export function ProjectsSection({
  projects,
  current,
  disabled,
  onShow,
  onLeave,
}: {
  projects: Projects
  /** The project whose list is open, by its id. */
  current: string | null
  /** The file cannot be written, so there can be no new project. */
  disabled: boolean
  onShow: (project: string) => void
  /** Closes the drawer without another list. */
  onLeave: () => void
}) {
  const { names, problem } = projects
  const [archiveShown, setArchiveShown] = useState(projects.find(current)?.archived ?? false)
  const all = projects.all ?? []
  const failed = projects.find(problem?.project ?? null)
  // A name typed while another device archived the project stays where the user types it.
  const named = useNamedAt(names, 'drawer')
  const active = all.filter(({ id, archived }) => !archived || id === named)
  const archived = all.filter((project) => !active.includes(project))
  // Beside the heading the largest text would have room for a few letters.
  const stacked = useWindowDimensions().fontScale > 1.6
  const newName = named === null && (
    <NameField
      names={names}
      id={null}
      place="drawer"
      label="Название нового проекта"
      placeholder="Название"
      height={34}
    />
  )
  const item = (project: ProjectListItem) => (
    <ProjectItem
      key={project.id}
      project={project}
      projects={projects}
      selected={current === project.id}
      onOpen={() => onShow(project.id)}
      onLeave={onLeave}
    />
  )
  return (
    <>
      <DrawerHeading title="Проекты">
        {newName ? (
          !stacked && newName
        ) : (
          <View style={{ marginVertical: (34 - touchTarget) / 2 }}>
            <IconButton
              label="Новый проект"
              icon={Plus}
              subtle
              iconSize={17}
              testID="new-project"
              disabled={disabled}
              onPress={() => void names.begin(null, 'drawer')}
            />
          </View>
        )}
      </DrawerHeading>
      {stacked && newName}
      {problem !== null && failed && <Alert>{`«${failed.name}». ${problem.text}`}</Alert>}
      <LostName names={names} place="drawer" />
      {active.map(item)}
      {archived.length > 0 && (
        <DrawerItem
          label="Архив проектов"
          icon={ChevronRight}
          count={archived.length}
          countLabel="проектов"
          expanded={archiveShown}
          testID="project-archive"
          onPress={() => setArchiveShown((shown) => !shown)}
        />
      )}
      {archiveShown && archived.map(item)}
    </>
  )
}
