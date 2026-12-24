import { expect, test } from 'vitest'
import type { TaskListItem } from '@/shared/api'
import { withSame } from './task-space'

const task = (id: string, title: string) => ({ id, title, children: [] }) as unknown as TaskListItem

test('a list that comes anew keeps the items that are the same, in its own order', () => {
  const [report, call] = [task('report', 'Отчёт'), task('call', 'Позвонить')]
  const renamed = task('call', 'Позвонить врачу')
  const added = task('gift', 'Подарок')
  const next = withSame([report, call], [added, structuredClone(renamed), structuredClone(report)])
  expect(next).toEqual([added, renamed, report])
  expect(next[2]).toBe(report)
  expect(next[1]).not.toBe(call)
})
