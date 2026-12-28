import type { Label } from '@steady/stores'
import { labelDeliveryNote } from '@steady/task-sync/label'
import { observer } from 'mobx-react-lite'
import { useRef } from 'react'
import type { HostInstance } from 'react-native'
import { useLabels } from '@/modules/space'
import { useNamedAt } from '@/shared/lib/typed-name'
import { Alert } from '@/shared/ui/alert'
import { MenuButton, useMenuAnchor } from '@/shared/ui/menu'
import { NameField } from '@/shared/ui/name-field'
import { ScreenHeading } from '@/shared/ui/screen'
import { LabelMenu, labelMenuLabel } from './label-menu'

/**
 * The heading of the list of `label`: `title` names it and the other labels of the filter, its name
 * is edited in place, and «⋯» opens its menu.
 */
export const LabelHeading = observer(function LabelHeading({
  label,
  caption,
  title,
  narrowed,
  onRemove,
}: {
  label: Label
  caption: string
  title: string
  narrowed: readonly string[]
  onRemove: (label: Label) => void
}) {
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  const { names, problem } = useLabels()
  const editing = useNamedAt(names, 'heading') === label.id
  const refusal = labelDeliveryNote(label.delivery)
  return (
    <>
      <ScreenHeading
        caption={caption}
        title={title}
        narrowed={narrowed}
        field={
          editing ? (
            <NameField
              names={names}
              id={label.id}
              place="heading"
              label="Название метки"
              height={44}
              fontSize={26}
            />
          ) : undefined
        }
        action={
          !editing && (
            <MenuButton
              ref={trigger}
              label={labelMenuLabel(label)}
              testID="label-menu"
              onPress={menu.show}
            />
          )
        }
      >
        {refusal !== null && <Alert>{refusal}</Alert>}
        {problem?.id === label.id && <Alert>{problem.text}</Alert>}
      </ScreenHeading>
      {menu.open && (
        <LabelMenu
          label={label}
          anchor={menu.anchor}
          place="heading"
          onRemove={() => onRemove(label)}
          onClose={menu.close}
        />
      )}
    </>
  )
})
