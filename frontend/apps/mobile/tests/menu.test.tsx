import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { Dimensions, StyleSheet, Text, type ViewStyle } from 'react-native'
import { Menu } from '@/shared/ui/menu'

const { height: windowHeight } = Dimensions.get('window')

/** The menu whose trigger is at `y` once its items made it `height` high. */
async function openMenu(y: number, height: number) {
  await render(
    <Menu anchor={{ x: 100, y, width: 32, height: 32 }} label="Приоритет" onClose={() => {}}>
      <Text>Самый низкий</Text>
    </Menu>,
  )
  const menu = screen.getByLabelText('Приоритет')
  await act(() => fireEvent(menu, 'layout', { nativeEvent: { layout: { height } } }))
  return StyleSheet.flatten(screen.getByLabelText('Приоритет').props.style as ViewStyle)!
}

test('a menu opens under its trigger, or above it without room below', async () => {
  expect((await openMenu(100, 300)).top).toBe(136)
  expect((await openMenu(windowHeight - 100, 300)).top).toBe(windowHeight - 404)
})

test('a menu higher than the screen, as with the largest font, stays on it and scrolls', async () => {
  const { maxHeight } = await openMenu(400, 0)
  expect(maxHeight).toEqual(expect.any(Number))
  // The layout reports the height it was limited to.
  const { top } = await openMenu(400, maxHeight as number)
  expect(top).toBeGreaterThanOrEqual(0)
  expect((top as number) + (maxHeight as number)).toBeLessThanOrEqual(windowHeight)
  let parent = screen.getByText('Самый низкий').parent
  while (parent && parent.type !== 'RCTScrollView') parent = parent.parent
  expect(parent).not.toBeNull()
})
