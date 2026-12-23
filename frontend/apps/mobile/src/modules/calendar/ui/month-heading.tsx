import { monthTitle } from '@steady/task-sync/calendar'
import CalendarSearch from 'lucide-react-native/icons/calendar-search'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import ChevronLeft from 'lucide-react-native/icons/chevron-left'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal'
import { useRef } from 'react'
import { Pressable, Text, View, type HostInstance } from 'react-native'
import { IconButton } from '@/shared/ui/icon-button'
import { Menu, MenuCheck, useMenuAnchor } from '@/shared/ui/menu'
import { ScreenHeading } from '@/shared/ui/screen'
import { dimensions, spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'

/** «Вид календаря»: whether the done tasks show too. */
function ViewButton({
  completed,
  onChange,
}: {
  completed: boolean
  onChange: (completed: boolean) => void
}) {
  const colors = useColors()
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel="Вид календаря"
        accessibilityState={{ expanded: menu.open }}
        testID="calendar-view"
        onPress={menu.show}
        style={({ pressed }) => ({
          minWidth: 58,
          minHeight: touchTarget,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 5,
          borderRadius: 13,
          backgroundColor: pressed ? colors.accent : colors.secondary,
        })}
      >
        <SlidersHorizontal size={dimensions['icon-small']} color={colors['secondary-foreground']} />
        <ChevronDown size={12} color={colors['secondary-foreground']} />
      </Pressable>
      {menu.open && (
        <Menu anchor={menu.anchor} label="Вид календаря" width={250} onClose={menu.close}>
          <MenuCheck
            label="Показывать выполненные"
            checked={completed}
            testID="calendar-completed"
            onPress={() => {
              menu.close()
              onChange(!completed)
            }}
          />
        </Menu>
      )}
    </>
  )
}

/** The month on screen with what shows in it; without `view` there is nothing to choose. */
export function MonthHeading({
  month,
  view,
}: {
  month: string
  view?: { completed: boolean; onChange: (completed: boolean) => void }
}) {
  return (
    <ScreenHeading
      caption="Календарь"
      title={monthTitle(month)}
      action={view && <ViewButton {...view} />}
    />
  )
}

/** The arrows of the months around «Сегодня», which goes back to the current day. */
export function MonthControls({
  onTurn,
  onToday,
}: {
  /** Goes a month on, or back for -1. */
  onTurn: (count: 1 | -1) => void
  onToday: () => void
}) {
  const colors = useColors()
  const muted = colors['muted-foreground']
  const arrow = { subtle: true, iconSize: dimensions['icon-small'] } as const
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <IconButton
        {...arrow}
        label="Предыдущий месяц"
        icon={ChevronLeft}
        testID="calendar-previous"
        onPress={() => onTurn(-1)}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Сегодня"
        testID="calendar-today"
        onPress={onToday}
        style={({ pressed }) => ({
          flexShrink: 1,
          minHeight: touchTarget,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing['space-2'],
          paddingHorizontal: spacing['space-4'],
          borderRadius: 10,
          backgroundColor: pressed ? colors.accent : 'transparent',
        })}
      >
        <CalendarSearch size={dimensions['icon-small']} color={muted} />
        <Text
          // Between the arrows a larger word would not fit in a line.
          maxFontSizeMultiplier={2}
          style={{
            flexShrink: 1,
            color: muted,
            fontSize: typography.body.size,
            fontWeight: '500',
          }}
        >
          Сегодня
        </Text>
      </Pressable>
      <IconButton
        {...arrow}
        label="Следующий месяц"
        icon={ChevronRight}
        testID="calendar-next"
        onPress={() => onTurn(1)}
      />
    </View>
  )
}
