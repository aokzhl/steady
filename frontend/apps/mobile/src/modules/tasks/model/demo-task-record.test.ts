import AsyncStorage from '@react-native-async-storage/async-storage'
import { demoTaskFor } from './demo-task-record'

jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn(),
}))

test('a failed time edit stays pending for its owner until a successful retry', async () => {
  const task = demoTaskFor('a')
  await task.load()
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('Disk full'))
  expect(await task.save({ minutes: 795 })).toBe(false)
  expect(task.committed?.minutes).toBe(540)
  expect(task.saveFailed).toBe(true)
  const other = demoTaskFor('b')
  await other.load()
  expect(other.saveFailed).toBe(false)
  expect(other.committed?.minutes).toBe(540)
  const original = demoTaskFor('a')
  jest.mocked(AsyncStorage.setItem).mockResolvedValueOnce()
  expect(await original.retry()).toBe(true)
  expect(original.committed?.minutes).toBe(795)
  expect(original.saveFailed).toBe(false)
})

test('overlapping edits commit in order and each confirmation follows its durable write', async () => {
  const task = demoTaskFor('c')
  await task.load()
  const firstWrite = Promise.withResolvers<void>()
  jest
    .mocked(AsyncStorage.setItem)
    .mockImplementationOnce(() => firstWrite.promise)
    .mockResolvedValueOnce()
  const time = task.save({ minutes: 720 })
  const completion = task.save({ completed: true })
  expect(task.committed).toEqual({ minutes: 540, completed: false })
  firstWrite.resolve()
  expect(await time).toBe(true)
  expect(await completion).toBe(true)
  expect(task.committed).toEqual({ minutes: 720, completed: true })
  expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(
    'steady.today.demo.c',
    JSON.stringify({ minutes: 720, completed: true }),
  )
})

test('opens a task saved for the owner before the storage adapter was extracted', async () => {
  const saved = { minutes: 0, completed: true }
  const getItem = jest.mocked(AsyncStorage.getItem)
  getItem.mockResolvedValueOnce(JSON.stringify(saved))
  const task = demoTaskFor('returning-owner')

  await task.load()

  expect(getItem).toHaveBeenLastCalledWith('steady.today.demo.returning-owner')
  expect(task.committed).toEqual(saved)
})
