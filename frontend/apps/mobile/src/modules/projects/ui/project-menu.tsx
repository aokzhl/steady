import type { Project } from '@steady/stores'
import { activeSessionProblem, projectColorName, projectColors } from '@steady/task-sync/project'
import Archive from 'lucide-react-native/icons/archive'
import ArrowRight from 'lucide-react-native/icons/arrow-right'
import Palette from 'lucide-react-native/icons/palette'
import Pencil from 'lucide-react-native/icons/pencil'
import { observer } from 'mobx-react-lite'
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
import { ProjectDot } from './project-dot'

/** The name of what opens the menu, a button or an action of a screen reader. */
export const projectMenuLabel = ({ name }: { name: string }) => 'Меню проекта ' + name

/**
 * The menu of a project that is not in the archive: «Переименовать», «Цвет» and «В архив». While a task of it
 * has the session, it does not go to the archive, and the menu leads to that task.
 */
export const ProjectMenu = observer(function ProjectMenu({
  project,
  anchor,
  onRename,
  onLeave,
  onClose,
}: {
  project: Project
  anchor: ReturnType<typeof useMenuAnchor>['anchor']
  onRename: () => void
  /** Closes what the menu is in, before the task of the session opens. */
  onLeave?: () => void
  onClose: () => void
}) {
  const focus = useFocus()
  const session = focus.session?.data ?? null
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
                      if (color !== project.color) void project.setColor(color)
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
            void project.archive()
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
              focus.openTask(working)
            }}
          />
        </>
      )}
    </Menu>
  )
})
