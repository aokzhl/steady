import type { ListContext, ProjectListItem, TaskList } from '@steady/task-sync'
import { projectDeliveryNote } from '@steady/task-sync/project'
import { listKey, listTitle } from '@steady/task-sync/task-list'
import type { LucideIcon } from 'lucide-react-native'
import Archive from 'lucide-react-native/icons/archive'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import CalendarRange from 'lucide-react-native/icons/calendar-range'
import CircleDot from 'lucide-react-native/icons/circle-dot'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import Inbox from 'lucide-react-native/icons/inbox'
import Layers from 'lucide-react-native/icons/layers'
import Menu from 'lucide-react-native/icons/menu'
import Plus from 'lucide-react-native/icons/plus'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import Trash from 'lucide-react-native/icons/trash-2'
import { useRef, useState } from 'react'
import { useWindowDimensions, View, type HostInstance } from 'react-native'
import { Alert } from '@/shared/ui/alert'
import { Drawer, DrawerDivider, DrawerHeading, DrawerItem } from '@/shared/ui/drawer'
import { IconButton } from '@/shared/ui/icon-button'
import { useMenuAnchor } from '@/shared/ui/menu'
import { spacing, touchTarget } from '@/shared/ui/theme'
import { BarIcon } from '@/shared/ui/top-bar'
import { newProject } from '../model/project-names'
import { useTaskCounts } from '../model/task-list'
import { ProjectDot } from './project-dot'
import { ProjectMenu, projectMenuLabel } from './project-menu'
import { ProjectNameField } from './project-name-field'
import { useRestoredTasks, useTasks, type Space } from './tasks-provider'

/** The lists of open tasks at the top of the drawer and the archive under them. */
const openLists = ['all', 'today', 'tomorrow', 'next7', 'inbox'] as const satisfies TaskList[]
const archiveLists = ['completed', 'deleted'] as const satisfies TaskList[]

const icons: Record<TaskList, LucideIcon> = {
  all: Layers,
  today: CircleDot,
  tomorrow: CalendarDays,
  next7: CalendarRange,
  inbox: Inbox,
  completed: Archive,
  deleted: Trash,
}

const title = 'Списки и проекты'

/** A project in the drawer: its dot, name and open tasks; a long press opens its menu. */
function ProjectItem({
  project,
  space,
  selected,
  onOpen,
}: {
  project: ProjectListItem
  space: Space
  selected: boolean
  onOpen: () => void
}) {
  const row = useRef<HostInstance>(null)
  const menu = useMenuAnchor(row)
  const { names, projectChanges } = space
  if (names.edits[project.id]?.place === 'drawer')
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
        <ProjectNameField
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
                  disabled={projectChanges.restoring}
                  onPress={() => void projectChanges.restore(project.id)}
                />
              ),
            }
          : { menu: { label: projectMenuLabel(project), open: menu.open, show: menu.show } })}
      />
      {menu.open && (
        <ProjectMenu
          project={project}
          anchor={menu.anchor}
          changes={projectChanges}
          onRename={() => names.begin(project.id, 'drawer')}
          onClose={menu.close}
        />
      )}
    </>
  )
}

/** «Проекты» with «＋», and «Архив проектов» at their end once there is one. */
function Projects({
  space,
  current,
  onShow,
}: {
  space: Space
  current: ListContext
  onShow: (list: ListContext) => void
}) {
  const { names, projectChanges, project: opened } = space
  const [archiveShown, setArchiveShown] = useState(opened?.archived ?? false)
  const projects = space.projects ?? []
  const { problem } = projectChanges
  const failed = projects.find(({ id }) => id === problem?.project)
  // A name typed while another device archived the project stays where the user types it.
  const active = projects.filter(
    ({ id, archived }) => !archived || names.edits[id]?.place === 'drawer',
  )
  const archived = projects.filter((project) => !active.includes(project))
  // Beside the heading the largest text would have room for a few letters.
  const stacked = useWindowDimensions().fontScale > 1.6
  const newName = names.edits[newProject] && (
    <ProjectNameField
      names={names}
      id={newProject}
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
      space={space}
      selected={listKey(current) === listKey({ project: project.id })}
      onOpen={() => onShow({ project: project.id })}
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
              disabled={space.unreadable}
              onPress={() => names.begin(newProject, 'drawer')}
            />
          </View>
        )}
      </DrawerHeading>
      {stacked && newName}
      {problem !== null && failed && <Alert>{`«${failed.name}». ${problem.text}`}</Alert>}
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

/**
 * The lists, the open ones with the number of their tasks, and the projects; choosing one shows it
 * and closes the drawer.
 */
function ListsDrawer({ onClose }: { onClose: () => void }) {
  const { space, today, list: current, showList } = useTasks()
  const counts = useTaskCounts(space?.owner ?? null, today, space?.opening ?? 0)
  function show(list: ListContext) {
    showList(list)
    onClose()
  }
  const item = (list: TaskList, count: number) => (
    <DrawerItem
      key={list}
      label={listTitle(list)}
      icon={icons[list]}
      count={count}
      countLabel="открытых"
      selected={list === current}
      testID={'list-' + list}
      onPress={() => show(list)}
    />
  )
  return (
    <Drawer
      title={title}
      closeLabel="Закрыть списки"
      onClose={onClose}
      // The back first gives up the name being typed.
      onBack={() => {
        if (!space?.names.cancelInDrawer()) onClose()
      }}
    >
      {openLists.map((list) => item(list, counts?.[list] ?? 0))}
      {space && <Projects space={space} current={current} onShow={show} />}
      <DrawerDivider />
      {archiveLists.map((list) => item(list, 0))}
    </Drawer>
  )
}

/** ☰ of the top bar, which opens «Списки и проекты» once the current list is known. */
export function ListsButton() {
  const restored = useRestoredTasks() !== null
  const [open, setOpen] = useState(false)
  return (
    <>
      <BarIcon label={title} icon={Menu} testID="open-lists" onPress={() => setOpen(true)} />
      {open && restored && <ListsDrawer onClose={() => setOpen(false)} />}
    </>
  )
}
