import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { EmptyList } from './empty-list'

/** The texts of the empty state, in order. */
function texts(props: Parameters<typeof EmptyList>[0]) {
  const markup = renderToStaticMarkup(createElement(EmptyList, props))
  return [...markup.matchAll(/<(?:h2|p)>([^<]+)</g)].map(([, text]) => text)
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
  expect(texts({ list: 'completed', storageEmpty: true, ...loaded })).toEqual([
    'Нет выполненных задач',
  ])
  expect(texts({ list: 'deleted', storageEmpty: true, ...loaded })).toEqual(['Удалённых задач нет'])
})
