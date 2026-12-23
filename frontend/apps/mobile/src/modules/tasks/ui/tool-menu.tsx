import type { LucideProps } from 'lucide-react-native'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import Clock3 from 'lucide-react-native/icons/clock-3'
import Play from 'lucide-react-native/icons/play'
import Settings2 from 'lucide-react-native/icons/settings-2'
import Timer from 'lucide-react-native/icons/timer'
import { timeToolsLabel } from '@steady/task-sync/task-row'
import { useRef } from 'react'
import type { HostInstance } from 'react-native'
import { Action } from '@/shared/ui/action'
import { IconButton } from '@/shared/ui/icon-button'
import { dimensions } from '@/shared/ui/theme'
import { Menu, MenuItem, MenuSeparator, useMenuAnchor } from '@/shared/ui/menu'

/** ▶ as the mockup draws it: filled with its colour. */
function FilledPlay(props: LucideProps) {
  return <Play {...props} fill={props.color ?? 'currentColor'} />
}

// None of the mockup's time tools runs yet, so each says it comes later.
const later = 'Появится позже'

/**
 * The time tools of a task: ▶ in its row or «Фокус ▾» in its details. Both open the mockup's
 * menu beside the button, whose tools are not available yet.
 */
export function ToolMenu({
  title,
  variant,
}: {
  title: string
  /** `compact` is ▶ alone, where the details have more buttons. */
  variant: 'row' | 'details' | 'compact'
}) {
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  const label = timeToolsLabel(title)
  return (
    <>
      {variant === 'row' ? (
        <IconButton ref={trigger} label={label} icon={FilledPlay} subtle onPress={menu.show} />
      ) : variant === 'compact' ? (
        <IconButton
          ref={trigger}
          label={label}
          icon={FilledPlay}
          iconSize={dimensions['icon-small']}
          filled
          testID="details-focus"
          onPress={menu.show}
        />
      ) : (
        <Action
          ref={trigger}
          label="Фокус"
          accessibilityLabel={label}
          testID="details-focus"
          centered
          variant="secondary"
          icon={FilledPlay}
          trailingIcon={ChevronDown}
          onPress={menu.show}
        />
      )}
      {menu.open && (
        <Menu anchor={menu.anchor} label="Инструменты времени" onClose={menu.close}>
          <MenuItem label="Помодоро" caption={later} icon={Timer} />
          <MenuItem label="Настроить помодоро…" caption={later} icon={Settings2} />
          <MenuSeparator />
          <MenuItem label="Секундомер" caption={later} icon={Clock3} />
        </Menu>
      )}
    </>
  )
}
