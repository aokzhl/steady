import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { ReportGroupRow, ReportRow, ReportToolTime } from '@steady/task-sync'
import type { ReportPlace, TimeReport } from '@/shared/api'

vi.mock('@/shared/api', () => ({}))

import { ReportCard } from './report-card'

const today = '2026-12-24'
const nothing: TimeReport = {
  seconds: 0,
  fullPomodoros: 0,
  groups: { tasks: [], projects: [], tools: [] },
  timeline: [],
  hasHistory: true,
  narrowed: {
    summary: false,
    timeline: false,
  },
}
const at = (time: string) => ({ day: today, time })
const both: ReportToolTime[] = [
  { tool: 'pomodoro', seconds: 3000 },
  { tool: 'timer', seconds: 2100 },
]
const row = (key: string, title: string, seconds: number): ReportGroupRow => ({
  ...{ key, title, seconds, share: seconds / 5400 },
  ...{ project: null, byTool: [], children: [] },
})
const draft: ReportRow = {
  ...{ task: 'draft', title: 'Черновик', parent: 'Макет', seconds: 1500, share: 0.3 },
  byTool: [{ tool: 'pomodoro', seconds: 1500 }],
}
const full: TimeReport = {
  ...nothing,
  seconds: 5400,
  fullPomodoros: 2,
  groups: {
    tasks: [
      { ...row('layout', 'Макет', 5100), byTool: both, children: [draft] },
      { ...row('none', 'Без задачи', 300), byTool: [{ tool: 'stopwatch', seconds: 300 }] },
    ],
    projects: [
      { ...row('home', 'Дом', 5100), byTool: both, project: { color: null, archived: true } },
      { ...row('none', 'Без задачи', 300), byTool: [{ tool: 'stopwatch', seconds: 300 }] },
    ],
    tools: [
      { ...row('pomodoro', 'Помодоро', 3000), byTool: [{ tool: 'pomodoro', seconds: 3000 }] },
    ],
  },
  timeline: [
    {
      kind: 'session',
      id: 'a',
      title: 'Черновик',
      parent: 'Макет',
      tool: 'pomodoro',
      from: at('10:00'),
      until: at('10:57'),
      zone: null,
      seconds: 3e3,
      activeSeconds: 3e3,
      breakSeconds: 300,
      pauseSeconds: 120,
      delivery: { state: 'pending' },
    },
    {
      kind: 'mark',
      id: 'b',
      title: 'Письмо',
      parent: null,
      at: at('11:05'),
      zone: null,
    },
  ],
}

const choices = ['Сводка', 'Хронология', 'Задачи', 'Проекты', 'Инструменты']
/** The words of the card, apart from its choices. */
function shown(
  report: TimeReport | null,
  view: 'summary' | 'timeline' = 'summary',
  group: ReportPlace['group'] = 'tasks',
) {
  const markup = renderToStaticMarkup(
    createElement(ReportCard, {
      report,
      of: '',
      reading: false,
      view,
      today,
      onView: vi.fn(),
      group,
      onGroup: vi.fn(),
      onResetFilters: vi.fn(),
      onRetry: vi.fn(),
    }),
  )
  const words = markup.replaceAll(/<[^>]+>/g, '|').split('|')
  return words.map((word) => word.trim()).filter((word) => word !== '' && !choices.includes(word))
}

test('the summary has the time of each task with its subtasks and tools', () => {
  const whole = ['Активное время', '1 ч 30 мин', 'Полные помодоро · 2']
  expect(shown(full)).toEqual([
    ...whole,
    ...['Макет', '1 ч 25 мин', 'Помодоро 50 мин · Таймер 35 мин'],
    ...['Черновик', '25 мин', 'Помодоро 25 мин'],
    ...['Без задачи', '5 мин', 'Секундомер 5 мин'],
  ])
  expect(shown(full, 'summary', 'projects').slice(3, 6)).toEqual([
    ...['Дом · в архиве', '1 ч 25 мин', 'Помодоро 50 мин · Таймер 35 мин'],
  ])
  // A tool by itself needs no list of tools.
  expect(shown(full, 'summary', 'tools').slice(3)).toEqual(['Помодоро', '50 мин'])
})

test('the timeline has the sessions and the marks, and what is not sent', () => {
  expect(shown(full, 'timeline').slice(3)).toEqual([
    'Макет ›',
    'Черновик',
    '50 мин',
    '24 дек. · 10:00 — 10:57 · Помодоро',
    '· Ожидает отправки',
    'Отдых 5 мин · пауза 2 мин',
    'Письмо',
    '24 дек. · 11:05 · выполнено',
  ])
})

test('an empty report tells its four reasons apart', () => {
  const reason = (report: TimeReport | null) => shown(report).slice(report ? 3 : 0)
  expect(reason({ ...nothing, hasHistory: false })[0]).toBe('Записей пока нет')
  expect(reason(nothing)[0]).toBe('За этот период записей нет')
  expect(reason({ ...nothing, narrowed: { summary: true, timeline: true } })).toEqual([
    'Нет записей по выбранным фильтрам',
    'Измените проект, метки или инструмент.',
    'Сбросить фильтры',
  ])
  expect(reason(null)).toEqual([
    'Не удалось прочитать записи',
    'Данные на месте. Повторите попытку.',
    'Повторить',
  ])
})
