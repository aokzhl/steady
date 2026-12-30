import ChevronDown from 'lucide-react-native/icons/chevron-down'
import { useRef, useState, type ReactNode } from 'react'
import { Pressable, Text, useWindowDimensions, type HostInstance } from 'react-native'
import { Menu, MenuAction, MenuChoice, useMenuAnchor } from './menu'
import { ValuePick } from './value-pick'
import { controlHeight, dimensions, spacing, touchSlop, typography, useColors } from './theme'

/** How many choices the menu draws at a time. */
const portion = 50

/**
 * A field that holds one of its values: it shows the current one and opens the menu of all of them, as
 * wide as the field; a long one goes on with «Показать ещё». A screen reader reads its `label` with the
 * value. A `chip` is as wide as its value and stands in a row with others, a `pick` in a line of text.
 */
export function Select<Value extends string | null>({
  label,
  hint,
  value,
  valueText,
  icon = null,
  choices,
  menuWidth = 0,
  look = 'field',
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
  look?: 'field' | 'chip' | 'pick'
  invalid?: boolean
  disabled?: boolean
  testID: string
  onOpen?: () => void
  onChange: (value: Value) => void
}) {
  const colors = useColors()
  const anchor = useRef<HostInstance>(null)
  const menu = useMenuAnchor(anchor)
  const [drawn, setDrawn] = useState(portion)
  // The largest text has room for a word or two in a line.
  const lines = useWindowDimensions().fontScale > 1.6 ? 2 : 1
  const chip = look === 'chip'
  function open() {
    onOpen?.()
    setDrawn(portion)
    menu.show()
  }
  const trigger = {
    ref: anchor,
    accessibilityLabel: `${label}: ${valueText}`,
    accessibilityHint: hint,
    testID,
    disabled,
    onPress: open,
  }
  const field = (
    <Pressable
      {...trigger}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      hitSlop={touchSlop}
      style={({ pressed }) => ({
        minHeight: controlHeight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: spacing['space-3'],
        borderWidth: 1,
        borderColor: invalid ? colors.destructive : chip ? 'transparent' : colors.input,
        borderRadius: chip ? 12 : 8,
        backgroundColor: pressed ? colors.accent : chip ? colors.secondary : colors.card,
        opacity: disabled ? 0.5 : 1,
        ...(chip && { flexShrink: 1 }),
      })}
    >
      {icon}
      <Text
        numberOfLines={lines}
        style={
          chip
            ? {
                flexShrink: 1,
                color: colors['secondary-foreground'],
                fontSize: typography.body.size,
                fontWeight: '500',
              }
            : { flex: 1, color: colors.foreground, fontSize: typography.body.size + 1 }
        }
      >
        {valueText}
      </Text>
      {!chip && <ChevronDown size={dimensions['icon-small']} color={colors['muted-foreground']} />}
    </Pressable>
  )
  return (
    <>
      {look === 'pick' ? <ValuePick {...trigger} icon={icon} text={valueText} /> : field}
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
