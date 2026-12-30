// The Assistant of production in the packaged Steady.app (#343), with the real model, for less than a cent:
//   mise run assistant:production         the consent, tasks from a text, a move with «Отменить», a note by its
//                                         meaning, a second Mac, turning it off
//   mise run assistant:production stop    the same, and before the end it waits until somebody stops the service and
//                                         starts it again, and checks that the tasks go on meanwhile
// It signs in to a test account of its own, whose tasks it deletes. How to make and remove the account:
// docs/assistant-production.md. With the addresses of a stand in STEADY_*_ORIGIN, all four of them, it runs there
// instead, and STEADY_CHECK_PASSWORD_FILE names another file with the password.
import { expect } from '@playwright/test'
import {
  askFor,
  assistantOrigin,
  bridge,
  closeMacs,
  dayAfter,
  dayOf,
  deleteTasks,
  email,
  field,
  inPanel,
  isStand,
  macs,
  openAssistant,
  openMac,
  panel,
  say,
  settled,
  slow,
  startMac,
  tasks,
  today,
  turnOff,
  writeNote,
} from './production-mac.mjs'

const checksStop = process.argv[2] === 'stop'

async function consent(page) {
  await openAssistant(page)
  const allow = inPanel(page, 'Разрешить')
  await expect(field(page).or(allow)).toBeVisible(slow)
  if (await allow.isVisible()) {
    await expect(panel(page)).toContainText('OpenRouter')
    await expect(panel(page)).toContainText('Ничего без вашего нажатия')
    await expect(field(page)).toHaveCount(0)
    await allow.click()
    say('Согласие: показано и дано')
  } else say('Согласие уже дано, прошлая проверка его не отозвала')
  await expect(field(page)).toBeEnabled(slow)
}

/** Two tasks from a phrase, on this Mac and on the other one. Returns the title of the visit. */
async function createTasks(page, other) {
  const asked = await askFor(
    page,
    'Завтра в 10:00 врач, послезавтра купить корм коту',
    'Новые задачи',
  )
  expect(await tasks(page)).toHaveLength(0)
  await asked.getByRole('button', { name: /^Добавить/ }).click()
  await expect(asked).toContainText('Добавлено: 2')
  await settled(page)
  const made = await tasks(page)
  expect(made.map((task) => task.scheduledOn).sort()).toEqual([dayAfter(1), dayAfter(2)])
  await expect.poll(async () => (await tasks(other)).length, slow).toBe(2)
  const { title } = made.find((task) => task.scheduledOn === dayAfter(1))
  say(`Задачи из текста: ${made.map((task) => `«${task.title}»`).join(', ')}, пришли на второй Mac`)
  return title
}

async function moveAndUndo(page, other, title) {
  const move = await askFor(page, `Перенеси задачу «${title}» на послезавтра`, 'Перенос')
  expect(await dayOf(page, title)).toBe(dayAfter(1))
  await move.getByRole('button', { name: /^Перенести/ }).click()
  await expect(move).toContainText('Перенесено: 1')
  await settled(page)
  await expect.poll(() => dayOf(other, title), slow).toBe(dayAfter(2))
  await move.getByRole('button', { name: 'Отменить', exact: true }).click()
  await expect(move.getByRole('button', { name: /^Перенести/ })).toBeEnabled()
  await expect.poll(() => dayOf(other, title), slow).toBe(dayAfter(1))
  say('Перенос применён и отменён, второй Mac видел оба изменения')
}

/** The words of the question are not in the note. It goes over Focus to the index, which takes some seconds. */
async function findNote(page, { title, note, question, quote }) {
  const found = await askFor(page, question, 'Найденные заметки', { times: 5, pause: 10_000 })
  await expect(found).toContainText(quote)
  await expect(found).toContainText(title)
  say(`Поиск по смыслу: «${question}» нашёл «${note}»`)
}

/** Whether the service answers. */
const answers = () =>
  fetch(assistantOrigin + '/health/ready', { signal: AbortSignal.timeout(5000) }).then(
    (response) => response.ok,
    () => false,
  )
/** Waits until the service is up or down; one request that got lost does not say that it is down. */
const until = (isUp) =>
  expect
    .poll(async () => [await answers(), await answers()], {
      ...{ timeout: 15 * 60_000, intervals: [3000] },
    })
    .toEqual([isUp, isUp])

/**
 * The tasks go on without the service, and what they say meanwhile is found once it is back. The app that starts
 * meanwhile keeps the chat it had open, where `asked` was asked. Returns the page of that start.
 */
async function withoutService(page, other, asked) {
  say('ОСТАНОВИТЕ Ассистента. Жду до 15 минут…')
  await until(false)
  say('Ассистент не отвечает, проверяю задачи')
  await bridge(page, 'createTask', { title: 'Без Ассистента', day: today })
  await expect.poll(() => dayOf(other, 'Без Ассистента'), slow).toBe(today)
  await bridge(other, 'createTask', { title: 'Со второго Mac', day: today })
  await expect.poll(() => dayOf(page, 'Со второго Mac'), slow).toBe(today)
  const note = {
    ...{ title: 'Съездить на дачу', note: 'Взять шланг и семена укропа' },
    ...{ question: 'Где у меня записано про огород?', quote: 'семена укропа' },
  }
  await writeNote(page, note)
  const [[scratch, app]] = macs
  await app.close()
  page = await startMac(scratch)
  await openAssistant(page)
  await expect(panel(page)).toContainText('Ассистент пока не отвечает', slow)
  say('Задачи идут в обе стороны, Steady после перезапуска говорит, что Ассистент не отвечает')
  say('ЗАПУСТИТЕ Ассистента. Жду до 15 минут…')
  await until(true)
  await expect(panel(page)).toContainText(asked, slow)
  await expect(panel(page)).not.toContainText('Ассистент пока не отвечает')
  await findNote(page, note)
  say('Ассистент вернулся: прежний чат на месте, заметка, написанная без него, найдена')
  return page
}

/** Deletes the tasks and waits until the other Mac has heard of it. */
async function clear(page, other) {
  await deleteTasks(page)
  await expect.poll(async () => (await tasks(other)).length, slow).toBe(0)
}

try {
  say(`Steady.app и ${isStand ? 'стенд' : 'production'}, аккаунт ${email}`)
  let page = await openMac()
  const other = await openMac()
  // What a run that failed has left.
  await clear(page, other)
  await consent(page)
  await moveAndUndo(page, other, await createTasks(page, other))
  const note = {
    ...{ title: 'Документы на машину', note: 'Полис ОСАГО заканчивается 14 марта' },
    ...{ question: 'Где я писал про страховку?', quote: 'ОСАГО' },
  }
  await writeNote(page, note)
  await findNote(page, note)
  if (checksStop) page = await withoutService(page, other, note.question)
  await turnOff(page)
  await clear(page, other)
  say('Готово')
} finally {
  await closeMacs()
}
