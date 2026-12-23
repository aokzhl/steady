import ChevronDown from 'lucide-react-native/icons/chevron-down'
import { useRef, useState, type ReactNode } from 'react'
import { Pressable, Text, useWindowDimensions, type HostInstance } from 'react-native'
import { Menu, MenuAction, MenuChoice, useMenuAnchor } from './menu'
import { controlHeight, dimensions, spacing, touchSlop, typography, useColors } from './theme'

/** How many choices the menu draws at a time. */
const portion = 50

/**
 * A field that holds one of its values: it shows the current one and opens the menu of all of them, as
 * wide as the field; a long one goes on with «Показать ещё». A screen reader reads its `label` with the
 * value.
 */
export function Select<Value extends string | null>({
  label,
  hint,
  value,
  valueText,
  icon = null,
  choices,
  menuWidth = 0,
  invalid = false,
  disabled = false,
  testID,
  onOpen,
  onChange,
}: {
  label: string
  /** What a tap opens, for a screen reader. */
  hint: string
  value: Value
  valueText: string
  icon?: ReactNode
  choices: readonly { value: Value; label: string; icon?: ReactNode }[]
  /** How wide the menu is at least, where the field is narrower than its choices. */
  menuWidth?: number
  invalid?: boolean
  disabled?: boolean
  testID: string
  onOpen?: () => void
  onChange: (value: Value) => void
}) {
  const colors = useColors()
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  const [drawn, setDrawn] = useState(portion)
  // The largest text has room for a word or two in a line.
  const lines = useWindowDimensions().fontScale > 1.6 ? 2 : 1
  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${valueText}`}
        accessibilityHint={hint}
        accessibilityState={{ disabled }}
        testID={testID}
        disabled={disabled}
        onPress={() => {
          onOpen?.()
          setDrawn(portion)
          menu.show()
        }}
        hitSlop={touchSlop}
        style={({ pressed }) => ({
          minHeight: controlHeight,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing['space-2'],
          paddingHorizontal: spacing['space-3'],
          borderWidth: 1,
          borderColor: invalid ? colors.destructive : colors.input,
          borderRadius: 8,
          backgroundColor: pressed ? colors.accent : colors.card,
          opacity: disabled ? 0.5 : 1,
        })}
      >
        {icon}
        <Text
          numberOfLines={lines}
          style={{ flex: 1, color: colors.foreground, fontSize: typography.body.size + 1 }}
        >
          {valueText}
        </Text>
        <ChevronDown size={dimensions['icon-small']} color={colors['muted-foreground']} />
      </Pressable>
      {menu.open && (
        <Menu
          anchor={menu.anchor}
          label={label}
          width={Math.max(menu.anchor?.width ?? 224, menuWidth)}
          onClose={menu.close}
        >
          {choices.slice(0, drawn).map((choice) => (
            <MenuChoice
              key={choice.value ?? 'none'}
              label={choice.label}
              icon={choice.icon}
              selected={choice.value === value}
              ticked
              onPress={() => {
                menu.close()
                if (choice.value !== value) onChange(choice.value)
              }}
            />
          ))}
          {choices.length > drawn && (
            <MenuAction
              label="Показать ещё"
              icon={ChevronDown}
              onPress={() => setDrawn(drawn + portion)}
            />
          )}
        </Menu>
      )}
    </>
  )
}
