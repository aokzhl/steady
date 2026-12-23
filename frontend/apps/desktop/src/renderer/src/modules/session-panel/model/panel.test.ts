import { expect, test } from 'vitest'
import type { ActiveSession } from '@steady/task-sync/time-session'
import { defaultPlan } from '@steady/task-sync/time-session'

import { earStatus, panelView } from './panel'

type Pomodoro = NonNullable<ActiveSession['pomodoro']>
const work: Pomodoro = {
  ...{ stage: 'work', waiting: false, interval: 2, plan: defaultPlan, last: false },
  ...{ leftMs: 60_000, adjustment: 5 },
}
const view = (session: Partial<Parameters<typeof panelView>[0]>) =>
  panelView({
    ...{ title: 'Макет', parent: null, running: true, unsaved: false, pomodoro: work },
    ...session,
  })

test('the work of a pomodoro has its pause, its break and the change of what is left', () => {
  expect(view({})).toEqual({
    ...{ parent: null, title: 'Макет', unsaved: false, adjusts: true },
    stage: { icon: 'work', text: 'Интервал 2 из 4' },
    actions: ['pause', 'takeBreak', 'stop'],
  })
  const single = { ...work, interval: 1, plan: { ...defaultPlan, intervals: 1 } }
  expect(view({ pomodoro: single }).actions).toEqual(['pause', 'stop'])
  const parent = { task: 'a', occurrence: 'b', title: 'Лендинг' }
  expect(view({ parent, title: 'Черновик' })).toMatchObject({
    ...{ parent: 'Лендинг', title: 'Черновик' },
  })
  expect(view({ title: null }).title).toBe('Без задачи')
})

test('a pause tells itself, and changes nothing of what is left', () => {
  expect(view({ running: false })).toMatchObject({
    stage: { icon: 'pause', text: 'Пауза · Интервал 2 из 4' },
    ...{ actions: ['resume', 'takeBreak', 'stop'], adjusts: false },
  })
})

test('a break and a stage that waits have what begins or ends them', () => {
  const rest: Pomodoro = { ...work, stage: 'shortBreak' }
  expect(view({ pomodoro: rest })).toMatchObject({
    stage: { icon: 'break', text: 'Короткий отдых' },
    ...{ actions: ['pause', 'backToWork', 'stop'], adjusts: false },
  })
  expect(view({ running: false, pomodoro: { ...rest, waiting: true } })).toMatchObject({
    stage: { icon: 'break', text: 'Короткий отдых' },
    actions: ['startBreak', 'backToWork', 'stop'],
  })
  const next = { ...work, waiting: true, leftMs: defaultPlan.work * 60_000 }
  expect(view({ running: false, pomodoro: next })).toMatchObject({
    stage: { icon: 'work', text: 'Интервал 2 из 4' },
    ...{ actions: ['startNextInterval', 'stop'], adjusts: false },
  })
})

test('the stopwatch has no break and nothing left to change', () => {
  expect(view({ pomodoro: null })).toMatchObject({
    stage: { icon: 'stopwatch', text: 'Секундомер' },
    ...{ actions: ['pause', 'stop'], adjusts: false },
  })
})

test('a session that could not be saved is saved again or stopped', () => {
  expect(view({ running: false, unsaved: true })).toMatchObject({
    stage: { icon: 'pause', text: 'Пауза · Интервал 2 из 4' },
    ...{ actions: ['stop'], unsaved: true, adjusts: false },
  })
})

test('the ear beside the notch says what goes on in a word', () => {
  const ear = (running: boolean, pomodoro: Pomodoro | null) => earStatus({ running, pomodoro })
  const rest: Pomodoro = { ...work, stage: 'longBreak' }
  expect([ear(true, work), ear(true, rest), ear(true, null)]).toEqual([
    { icon: 'work', text: 'Работа' },
    { icon: 'break', text: 'Отдых' },
    { icon: 'stopwatch', text: 'Секундомер' },
  ])
  expect([ear(false, work), ear(false, rest), ear(false, null)].map(({ text }) => text)).toEqual([
    ...['Пауза', 'Пауза', 'Пауза'],
  ])
  // A break that waits to begin is not a pause.
  expect(ear(false, { ...rest, waiting: true }).text).toBe('Отдых')
})
