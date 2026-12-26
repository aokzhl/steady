import type { Label } from '@steady/stores'
import { labelDeliveryNote } from '@steady/task-sync/label'
import Hash from 'lucide-react-native/icons/hash'
import { observer } from 'mobx-react-lite'
import { useRef } from 'react'
import { View, type HostInstance } from 'react-native'
import { useLabels } from '@/modules/space'
import { useNamedAt } from '@/shared/lib/typed-name'
import { Alert } from '@/shared/ui/alert'
import { DrawerHeading, DrawerItem } from '@/shared/ui/drawer'
import { useMenuAnchor } from '@/shared/ui/menu'
import { LostName, NameField } from '@/shared/ui/name-field'
import { spacing, useColors } from '@/shared/ui/theme'
import { LabelMenu, labelMenuLabel } from './label-menu'

/** A label in the drawer; a long press opens its menu. */
const LabelItem = observer(function LabelItem({
  label,
  selected,
  onRemove,
  onOpen,
}: {
  label: Label
  selected: boolean
  onRemove: () => void
  onOpen: () => void
}) {
  const colors = useColors()
  const row = useRef<HostInstance>(null)
  const menu = useMenuAnchor(row)
  const { names } = useLabels()
  if (useNamedAt(names, 'drawer') === label.id)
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
        <Hash size={15} color={colors['muted-foreground']} />
        <NameField names={names} id={label.id} place="drawer" label="Название метки" height={36} />
      </View>
    )
  return (
    <>
      <DrawerItem
        ref={row}
        label={label.name}
        icon={Hash}
        count={0}
        countLabel="открытых"
        selected={selected}
        problem={labelDeliveryNote(label.delivery)}
        testID="label"
        onPress={onOpen}
        menu={{ label: labelMenuLabel(label), open: menu.open, show: menu.show }}
      />
      {menu.open && (
        <LabelMenu
          label={label}
          anchor={menu.anchor}
          place="drawer"
          onRemove={onRemove}
          onClose={menu.close}
        />
      )}
    </>
  )
})

/** «Метки» of the drawer, once there is one: a label is created where a task gets it. */
export const LabelsSection = observer(function LabelsSection({
  current,
  onRemove,
  onShow,
}: {
  /** The label whose list is open, by its id. */
  current: string | null
  onRemove: (label: Label) => void
  onShow: (label: string) => void
}) {
  const labels = useLabels()
  const { problem } = labels
  const failed = labels.find(problem?.id ?? null)
  const lost = <LostName names={labels.names} place="drawer" />
  if (!labels.all?.length) return lost
  return (
    <>
      <DrawerHeading title="Метки" />
      {lost}
      {problem !== null && failed && <Alert>{`«${failed.name}». ${problem.text}`}</Alert>}
      {labels.all.map((label) => (
        <LabelItem
          key={label.id}
          label={label}
          selected={current === label.id}
          onRemove={() => onRemove(label)}
          onOpen={() => onShow(label.id)}
        />
      ))}
    </>
  )
})
