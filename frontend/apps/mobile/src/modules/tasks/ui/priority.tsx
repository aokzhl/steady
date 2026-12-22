import type { TaskPriority } from '@steady/task-sync'
import {
  priorityFlagLabel,
  priorityLabel,
  priorityToken,
  taskPriorities,
} from '@steady/task-sync/task-priority'
import Flag from 'lucide-react-native/icons/flag'
import { useRef, useState } from 'react'
import { Pressable, View, type HostInstance } from 'react-native'
import { measureAnchor, Menu, MenuChoice, type Rect } from '@/shared/ui/menu'
import { controlHeight, dimensions, touchSlop, touchTarget, useColors } from '@/shared/ui/theme'

/** How wide the phone mockups draw the flag button beside the schedule chip. */
const buttonWidth = 32

/** The flag of a priority in its colour; hollow and muted for «Без приоритета». */
function PriorityFlag({ priority }: { priority: TaskPriority | null }) {
  const colors = useColors()
  const token = priorityToken(priority)
  const color = colors[token ?? 'muted-foreground']
  // The mockups fill a chosen flag with 23% of its colour.
  return <Flag size={dimensions['icon-small']} color={color} fill={token ? color + '3B' : 'none'} />
}

/** The flag of a task in its row, which a screen reader reads as «Приоритет: Высокий». */
export function PriorityMark({ priority }: { priority: TaskPriority }) {
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={priorityFlagLabel(priority)}>
      <PriorityFlag priority={priority} />
    </View>
  )
}

/**
 * The flag beside the schedule chip. It opens the menu of the six priorities with the current one
 * marked; a choice closes the menu.
 */
export function PriorityPicker({
  priority,
  disabled = false,
  onOpen,
  onChange,
}: {
  priority: TaskPriority | null
  disabled?: boolean
  onOpen?: () => void
  onChange: (priority: TaskPriority | null) => void
}) {
  const colors = useColors()
  const trigger = useRef<HostInstance>(null)
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<Rect | null>(null)
  function show() {
    onOpen?.()
    setAnchor(null)
    setOpen(true)
    measureAnchor(trigger, setAnchor)
  }
  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={priorityFlagLabel(priority)}
        accessibilityHint="Открывает выбор приоритета"
        accessibilityState={{ disabled }}
        testID="priority-flag"
        disabled={disabled}
        onPress={show}
        hitSlop={{
          top: touchSlop,
          bottom: touchSlop,
          left: 0,
          right: touchTarget - buttonWidth,
        }}
        style={({ pressed }) => ({
          width: buttonWidth,
          minHeight: controlHeight,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 12,
          backgroundColor: pressed ? colors.accent : colors.secondary,
          opacity: disabled ? 0.5 : 1,
        })}
      >
        <PriorityFlag priority={priority} />
      </Pressable>
      {open && (
        <Menu anchor={anchor} label="Приоритет" width={192} onClose={() => setOpen(false)}>
          {taskPriorities.map((value) => (
            <MenuChoice
              key={value ?? 'none'}
              label={priorityLabel(value)}
              icon={<PriorityFlag priority={value} />}
              selected={value === priority}
              onPress={() => {
                setOpen(false)
                if (value !== priority) onChange(value)
              }}
            />
          ))}
        </Menu>
      )}
    </>
  )
}
