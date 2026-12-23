import type { LabelListItem } from '@steady/task-sync'
import { labelDeliveryNote } from '@steady/task-sync/label'
import { useRef } from 'react'
import type { HostInstance } from 'react-native'
import { useNamedAt } from '@/shared/lib/typed-name'
import { Alert } from '@/shared/ui/alert'
import { MenuButton, useMenuAnchor } from '@/shared/ui/menu'
import { NameField } from '@/shared/ui/name-field'
import { ScreenHeading } from '@/shared/ui/screen'
import type { Labels } from '../model/labels'
import { LabelMenu, labelMenuLabel } from './label-menu'

/**
 * The heading of the list of `label`: `title` names it and the other labels of the filter, its name
 * is edited in place, and «⋯» opens its menu.
 */
export function LabelHeading({
  label,
  labels,
  caption,
  title,
  narrowed,
}: {
  label: LabelListItem
  labels: Labels
  caption: string
  title: string
  narrowed: readonly string[]
}) {
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  const { names, problem } = labels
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
        {problem?.label === label.id && <Alert>{problem.text}</Alert>}
      </ScreenHeading>
      {menu.open && (
        <LabelMenu
          label={label}
          labels={labels}
          anchor={menu.anchor}
          place="heading"
          onClose={menu.close}
        />
      )}
    </>
  )
}
