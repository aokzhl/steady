import type { ProjectListItem } from '@steady/task-sync'
import { activeSessionProblem, projectColorName, projectColors } from '@steady/task-sync/project'
import Archive from 'lucide-react-native/icons/archive'
import ArrowRight from 'lucide-react-native/icons/arrow-right'
import Palette from 'lucide-react-native/icons/palette'
import Pencil from 'lucide-react-native/icons/pencil'
import { Fragment, useRef } from 'react'
import type { HostInstance } from 'react-native'
import { useFocus } from '@/modules/focus'
import {
  Menu,
  MenuAction,
  MenuChoice,
  MenuItem,
  MenuSeparator,
  useMenuAnchor,
} from '@/shared/ui/menu'
import type { Projects } from '../model/projects'
import { ProjectDot } from './project-dot'

/** The name of what opens the menu, a button or an action of a screen reader. */
export const projectMenuLabel = ({ name }: { name: string }) => 'Меню проекта ' + name

/**
 * The menu of a project that is not in the archive: «Переименовать», «Цвет» and «В архив». While a task of it
 * has the session, it does not go to the archive, and the menu leads to that task.
 */
export function ProjectMenu({
  project,
  projects,
  anchor,
  onRename,
  onLeave,
  onClose,
}: {
  project: ProjectListItem
  projects: Projects
  anchor: ReturnType<typeof useMenuAnchor>['anchor']
  onRename: () => void
  /** Closes what the menu is in, before the task of the session opens. */
  onLeave?: () => void
  onClose: () => void
}) {
  const { session, openTask } = useFocus()
  const working = session?.project === project.id ? (session.owner?.occurrence ?? null) : null
  const colorItem = useRef<HostInstance>(null)
  const colors = useMenuAnchor(colorItem)
  return (
    <Menu
      anchor={anchor}
      label={projectMenuLabel(project)}
      width={working === null ? 192 : 256}
      onClose={onClose}
      submenu={
        colors.open
          ? {
              anchor: colors.anchor,
              label: 'Цвет',
              children: projectColors.map((color) => (
                <Fragment key={color ?? 'none'}>
                  {color === null && <MenuSeparator />}
                  <MenuChoice
                    label={projectColorName(color)}
                    icon={<ProjectDot color={color} size={10} />}
                    selected={color === project.color}
                    onPress={() => {
                      onClose()
                      if (color !== project.color) projects.setColor(project.id, color)
                    }}
                  />
                </Fragment>
              )),
            }
          : null
      }
    >
      <MenuAction
        label="Переименовать"
        icon={Pencil}
        onPress={() => {
          onClose()
          onRename()
        }}
      />
      <MenuAction
        ref={colorItem}
        label="Цвет"
        icon={Palette}
        expanded={colors.open}
        onPress={() => (colors.open ? colors.close() : colors.show())}
      />
      <MenuSeparator />
      {working === null ? (
        <MenuAction
          label="В архив"
          icon={Archive}
          onPress={() => {
            onClose()
            projects.archive(project.id)
          }}
        />
      ) : (
        <>
          <MenuItem label="В архив" caption={activeSessionProblem} icon={Archive} />
          <MenuAction
            label="К текущей задаче"
            icon={ArrowRight}
            testID="open-session-task"
            onPress={() => {
              onClose()
              onLeave?.()
              openTask(working)
            }}
          />
        </>
      )}
    </Menu>
  )
}
