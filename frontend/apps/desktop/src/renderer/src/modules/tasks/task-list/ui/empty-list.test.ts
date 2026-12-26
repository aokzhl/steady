import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { noFilter } from '@steady/task-sync/list-filter'

import { EmptyList } from './empty-list'

/** The texts of the empty state, in order. */
type Props = Parameters<typeof EmptyList>[0]
function texts(props: Omit<Props, 'filter' | 'labels' | 'onReset'> & Partial<Props>) {
  const markup = renderToStaticMarkup(
    createElement(EmptyList, { filter: noFilter, labels: [], onReset: () => {}, ...props }),
  )
  return [...markup.matchAll(/<(?:h2|p|button)[^>]*>([^<]+)</g)].map(([, text]) => text)
}

test('before the first load ends every empty list says that its tasks are still to come', () => {
  for (const list of [
    'all',
    'today',
    'tomorrow',
    'next7',
    'inbox',
    'completed',
    'deleted',
  ] as const)
    for (const storageEmpty of [true, false]) {
      expect(texts({ list, storageEmpty, firstLoad: 'loading' })).toEqual(['Загружаем задачи…'])
      expect(texts({ list, storageEmpty, firstLoad: 'offline' })).toEqual([
        'Нет связи. Задачи загрузятся, когда появится сеть.',
      ])
    }
})

test('a loaded space tells an empty storage from an empty list', () => {
  const loaded = { firstLoad: 'loaded' } as const
  expect(texts({ list: 'today', storageEmpty: true, ...loaded })).toEqual([
    'Задач пока нет',
    'Добавьте первую задачу в строке выше',
  ])
  expect(texts({ list: 'today', storageEmpty: false, ...loaded })).toEqual(['На сегодня задач нет'])
  expect(
    texts({
      list: 'today',
      storageEmpty: false,
      ...loaded,
      filter: { ...noFilter, labels: ['дизайн'] },
      labels: [{ id: 'дизайн', name: 'дизайн', color: null, createdAt: null }],
    }),
  ).toEqual(['Нет задач по выбранным фильтрам', 'Измените метки', 'Сбросить фильтры'])
  expect(texts({ list: 'completed', storageEmpty: true, ...loaded })).toEqual([
    'Нет выполненных задач',
  ])
  expect(texts({ list: 'deleted', storageEmpty: true, ...loaded })).toEqual(['Удалённых задач нет'])
})
