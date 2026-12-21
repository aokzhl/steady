import ChevronDown from 'lucide-react-native/icons/chevron-down'
import Clock3 from 'lucide-react-native/icons/clock-3'
import Play from 'lucide-react-native/icons/play'
import Settings2 from 'lucide-react-native/icons/settings-2'
import Timer from 'lucide-react-native/icons/timer'
import { timeToolsLabel } from '@steady/task-sync/task-row'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { IconButton } from '@/shared/ui/icon-button'
import { Sheet } from '@/shared/ui/sheet'
import { dimensions, spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'

// The time tools of the mockup's menu. None runs yet, so each shows that it comes later.
const tools = [
  { label: 'Помодоро', icon: Timer },
  { label: 'Настроить помодоро…', icon: Settings2 },
  { label: 'Секундомер', icon: Clock3 },
] as const

function ToolItems() {
  const colors = useColors()
  return tools.map(({ label, icon: Icon }, index) => (
    <View
      key={label}
      accessible
      accessibilityRole="menuitem"
      accessibilityLabel={`${label}, появится позже`}
      accessibilityState={{ disabled: true }}
      style={{
        minHeight: touchTarget + spacing['space-1'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-3'],
        borderTopWidth: index === 2 ? 1 : 0,
        borderTopColor: colors.border,
        opacity: 0.55,
      }}
    >
      <Icon size={dimensions['icon-control']} color={colors['muted-foreground']} />
      <View style={{ flex: 1, paddingVertical: spacing['space-2'] }}>
        <Text style={{ color: colors.foreground, fontSize: typography.body.size + 1 }}>
          {label}
        </Text>
        <Text
          style={{
            color: colors['muted-foreground'],
            fontSize: typography.caption.size,
            lineHeight: typography.caption.lineHeight,
          }}
        >
          Появится позже
        </Text>
      </View>
    </View>
  ))
}

/**
 * The time tools of a task: ▶ in its row or «Фокус ▾» in its details. Both open the menu of the
 * mockup, whose tools are not available yet.
 */
export function ToolMenu({ title, variant }: { title: string; variant: 'row' | 'details' }) {
  const [open, setOpen] = useState(false)
  const label = timeToolsLabel(title)
  return (
    <>
      {variant === 'row' ? (
        <IconButton label={label} icon={Play} filled onPress={() => setOpen(true)} />
      ) : (
        <Action
          label="Фокус"
          accessibilityLabel={label}
          testID="details-focus"
          variant="secondary"
          icon={Play}
          trailingIcon={ChevronDown}
          onPress={() => setOpen(true)}
        />
      )}
      {open && (
        <Sheet
          title="Инструменты времени"
          onClose={() => setOpen(false)}
          footer={<Action label="Закрыть" variant="text" onPress={() => setOpen(false)} />}
        >
          <ToolItems />
        </Sheet>
      )}
    </>
  )
}
