import type { LabelListItem } from '@steady/task-sync'
import { labelDeliveryNote } from '@steady/task-sync/label'
import Hash from 'lucide-react-native/icons/hash'
import { useRef } from 'react'
import { View, type HostInstance } from 'react-native'
import { useNamedAt } from '@/shared/lib/typed-name'
import { Alert } from '@/shared/ui/alert'
import { DrawerHeading, DrawerItem } from '@/shared/ui/drawer'
import { useMenuAnchor } from '@/shared/ui/menu'
import { LostName, NameField } from '@/shared/ui/name-field'
import { spacing, useColors } from '@/shared/ui/theme'
import type { Labels } from '../model/labels'
import { LabelMenu, labelMenuLabel } from './label-menu'

/** A label in the drawer; a long press opens its menu. */
function LabelItem({
  label,
  labels,
  selected,
  onOpen,
}: {
  label: LabelListItem
  labels: Labels
  selected: boolean
  onOpen: () => void
}) {
  const colors = useColors()
  const row = useRef<HostInstance>(null)
  const menu = useMenuAnchor(row)
  if (useNamedAt(labels.names, 'drawer') === label.id)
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
        <NameField
          names={labels.names}
          id={label.id}
          place="drawer"
          label="Название метки"
          height={36}
        />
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
          labels={labels}
          anchor={menu.anchor}
          place="drawer"
          onClose={menu.close}
        />
      )}
    </>
  )
}

/** «Метки» of the drawer, once there is one: a label is created where a task gets it. */
export function LabelsSection({
  labels,
  current,
  onShow,
}: {
  labels: Labels
  /** The label whose list is open, by its id. */
  current: string | null
  onShow: (label: string) => void
}) {
  const { problem } = labels
  const failed = labels.find(problem?.label ?? null)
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
          labels={labels}
          selected={current === label.id}
          onOpen={() => onShow(label.id)}
        />
      ))}
    </>
  )
}
