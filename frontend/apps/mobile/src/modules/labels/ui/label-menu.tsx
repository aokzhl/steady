import type { Label } from '@steady/stores'
import Pencil from 'lucide-react-native/icons/pencil'
import Trash from 'lucide-react-native/icons/trash-2'
import { observer } from 'mobx-react-lite'
import { useLabels } from '@/modules/space'
import { beginName, type NamePlace } from '@/shared/lib/typed-name'
import { Menu, MenuAction, MenuSeparator, type useMenuAnchor } from '@/shared/ui/menu'

/** The name of what opens the menu, a button or an action of a screen reader. */
export const labelMenuLabel = ({ name }: { name: string }) => 'Меню метки ' + name

/** The menu of a label: «Переименовать», in a field at `place`, and «Удалить». */
export const LabelMenu = observer(function LabelMenu({
  label,
  anchor,
  place,
  onRemove,
  onClose,
}: {
  label: Label
  anchor: ReturnType<typeof useMenuAnchor>['anchor']
  place: NamePlace
  onRemove: () => void
  onClose: () => void
}) {
  const { names } = useLabels()
  return (
    <Menu anchor={anchor} label={labelMenuLabel(label)} width={192} onClose={onClose}>
      <MenuAction
        label="Переименовать"
        icon={Pencil}
        onPress={() => {
          onClose()
          void beginName(names, label, place)
        }}
      />
      <MenuSeparator />
      <MenuAction
        label="Удалить"
        icon={Trash}
        destructive
        onPress={() => {
          onClose()
          onRemove()
        }}
      />
    </Menu>
  )
})
