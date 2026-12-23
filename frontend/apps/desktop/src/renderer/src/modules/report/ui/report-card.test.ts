import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { TimeReport } from '@/shared/api'

vi.mock('@/shared/api', () => ({}))

import { ReportCard } from './report-card'

const today = '2026-12-24'
const nothing: TimeReport = {
  seconds: 0,
  fullPomodoros: 0,
  rows: [],
  groups: { tasks: [], projects: [], tools: [] },
  timeline: [],
  hasHistory: true,
  narrowed: {
    summary: false,
    timeline: false,
  },
}
const at = (time: string) => ({ day: today, time })
const full: TimeReport = {
  ...nothing,
  seconds: 5400,
  fullPomodoros: 2,
  rows: [
    {
      task: 'draft',
      title: 'Черновик',
      parent: 'Макет',
      seconds: 4500,
      share: 5 / 6,
      byTool: [
        {
          tool: 'pomodoro',
          seconds: 3e3,
        },
        {
          tool: 'timer',
          seconds: 1500,
        },
      ],
    },
    {
      task: null,
      title: null,
      parent: null,
      seconds: 900,
      share: 1 / 6,
      byTool: [
        {
          tool: 'stopwatch',
          seconds: 900,
        },
      ],
    },
  ],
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

/** The words of the card, apart from its choices. */
function shown(report: TimeReport | null, view: 'summary' | 'timeline' = 'summary') {
  const markup = renderToStaticMarkup(
    createElement(ReportCard, {
      report,
      reading: false,
      view,
      today,
      onView: vi.fn(),
      onAllTools: vi.fn(),
      onRetry: vi.fn(),
    }),
  )
  const words = markup.replaceAll(/<[^>]+>/g, '|').split('|')
  return words
    .map((word) => word.trim())
    .filter((word) => word !== '' && word !== 'Сводка' && word !== 'Хронология')
}

test('the summary has the time of each task with its tools', () => {
  expect(shown(full)).toEqual([
    'Активное время',
    ...['1 ч 30 мин', 'Полные помодоро · 2'],
    ...['Макет ›', 'Черновик', '1 ч 15 мин', 'Помодоро 50 мин · Таймер 25 мин'],
    ...['Без задачи', '15 мин', 'Секундомер 15 мин'],
  ])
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
    'Сбросить фильтр',
  ])
  expect(reason(null)).toEqual([
    'Не удалось прочитать записи',
    'Данные на месте. Повторите попытку.',
    'Повторить',
  ])
})
