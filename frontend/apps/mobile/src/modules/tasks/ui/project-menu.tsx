import type { ProjectListItem } from '@steady/task-sync'
import { projectColorName, projectColors } from '@steady/task-sync/project'
import Archive from 'lucide-react-native/icons/archive'
import Palette from 'lucide-react-native/icons/palette'
import Pencil from 'lucide-react-native/icons/pencil'
import { Fragment, useRef, useState, type RefObject } from 'react'
import type { HostInstance } from 'react-native'
import {
  measureAnchor,
  Menu,
  MenuAction,
  MenuChoice,
  MenuSeparator,
  type Rect,
} from '@/shared/ui/menu'
import { ProjectDot } from './project-dot'
import type { Space } from './tasks-provider'

/** The name of what opens the menu, a button or an action of a screen reader. */
export const projectMenuLabel = ({ name }: { name: string }) => 'Меню проекта ' + name

/** Whether the menu of `trigger` is open, and where. */
export function useMenuAnchor(trigger: RefObject<HostInstance | null>) {
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<Rect | null>(null)
  return {
    open,
    anchor,
    show() {
      setAnchor(null)
      setOpen(true)
      measureAnchor(trigger, setAnchor)
    },
    close: () => setOpen(false),
  }
}

/** The menu of a project that is not in the archive: «Переименовать», «Цвет» and «В архив». */
export function ProjectMenu({
  project,
  anchor,
  changes,
  onRename,
  onClose,
}: {
  project: ProjectListItem
  anchor: Rect | null
  changes: Space['projectChanges']
  onRename: () => void
  onClose: () => void
}) {
  const colorItem = useRef<HostInstance>(null)
  const colors = useMenuAnchor(colorItem)
  return (
    <Menu
      anchor={anchor}
      label={projectMenuLabel(project)}
      width={192}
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
                      if (color !== project.color) changes.setColor(project.id, color)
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
      <MenuAction
        label="В архив"
        icon={Archive}
        onPress={() => {
          onClose()
          changes.archive(project.id)
        }}
      />
    </Menu>
  )
}
