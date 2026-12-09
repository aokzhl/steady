import AsyncStorage from '@react-native-async-storage/async-storage'
import { render, screen } from '@testing-library/react-native'
import { TodayTasks } from '@/modules/tasks'

jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn() }))

test('an already open task list follows the owner supplied by the page', async () => {
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async (key) =>
      JSON.stringify({ minutes: 540, completed: key === 'steady.today.demo.account-a' }),
    )
  await render(<TodayTasks owner="account-a" />)
  expect(await screen.findByText('Выполнено')).toBeVisible()
  await screen.rerender(<TodayTasks owner="guest" />)
  expect(await screen.findByText('Запланировано')).toBeVisible()
  expect(screen.queryByText('Выполнено')).toBeNull()
  await screen.rerender(<TodayTasks owner="account-a" />)
  expect(await screen.findByText('Выполнено')).toBeVisible()
})
