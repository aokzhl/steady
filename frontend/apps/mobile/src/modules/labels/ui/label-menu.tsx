import type { LabelListItem } from '@steady/task-sync'
import Pencil from 'lucide-react-native/icons/pencil'
import Trash from 'lucide-react-native/icons/trash-2'
import type { NamePlace } from '@/shared/lib/typed-name'
import { Menu, MenuAction, MenuSeparator, type useMenuAnchor } from '@/shared/ui/menu'
import type { Labels } from '../model/labels'

/** The name of what opens the menu, a button or an action of a screen reader. */
export const labelMenuLabel = ({ name }: { name: string }) => 'Меню метки ' + name

/** The menu of a label: «Переименовать», in a field at `place`, and «Удалить». */
export function LabelMenu({
  label,
  labels,
  anchor,
  place,
  onClose,
}: {
  label: LabelListItem
  labels: Labels
  anchor: ReturnType<typeof useMenuAnchor>['anchor']
  place: NamePlace
  onClose: () => void
}) {
  return (
    <Menu anchor={anchor} label={labelMenuLabel(label)} width={192} onClose={onClose}>
      <MenuAction
        label="Переименовать"
        icon={Pencil}
        onPress={() => {
          onClose()
          void labels.names.begin(label, place)
        }}
      />
      <MenuSeparator />
      <MenuAction
        label="Удалить"
        icon={Trash}
        destructive
        onPress={() => {
          onClose()
          labels.remove(label.id)
        }}
      />
    </Menu>
  )
}
