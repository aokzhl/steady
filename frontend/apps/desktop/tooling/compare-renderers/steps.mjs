// What the user does in both renderers. Each step begins where the one before has ended.

/** What the steps of every flow do. */
function handsOf(page) {
  const main = (act, value) => page.evaluate(act, value)
  const inspector = page.locator('[data-inspector]')
  const inDetails = (name) => inspector.getByRole('button', { name })
  return {
    ...{ main, inspector, inDetails },
    /** The commands that fail from now on, `null` for none, and the words of a refusal. */
    fail: (fails, refusal = null) =>
      main((next) => Object.assign(window.__main, next), { fails, refusal }),
    slow: (delay) => main((next) => (window.__main.delay = next), delay),
    pause: (ms = 60) => page.waitForTimeout(ms),
    press: (key) => page.keyboard.press(key),
    goTo: (list) =>
      page.locator('.sidebar').getByRole('button', { name: list, exact: true }).click(),
    module: (name) => page.locator('.rail').getByRole('button', { name, exact: true }).click(),
    undo: () => page.locator('.app-notice').getByRole('button').click(),
    async pickDay(preset) {
      await inDetails(/Расписание/)
        .first()
        .click()
      await page.locator('.schedule-popover').getByRole('button', { name: preset }).first().click()
      await page.locator('.schedule-popover').getByRole('button', { name: 'Готово' }).click()
    },
    dialog: page.getByRole('dialog'),
    inDialog: (name) => page.getByRole('dialog').getByRole('button', { name, exact: true }),
  }
}

/** The steps for a page with the tasks of `fake-main.js`, by their names. */
function taskSteps(page) {
  const { main, fail, slow, pause, press, goTo, module, undo, pickDay, inspector, inDetails } =
    handsOf(page)

  const row = (id) => page.locator(`.task-list [data-task-id="o-${id}"]`)
  const mark = (id) => row(id).getByRole('checkbox').click()
  const open = async (id) => {
    await row(id).locator('.task-open').click()
    await pause()
  }
  const title = inspector.locator('textarea')
  const line = page.locator('.quick-add input')
  const newTitle = inspector.getByLabel('Название', { exact: true })
  const note = inspector.locator('.tiptap').last()
  const pickMenu = (name) => page.getByRole('menuitemradio', { name }).click()
  const search = async (text) => {
    await press('Meta+k')
    await page.getByLabel('Найти задачу').fill(text)
    await pause(120)
    await press('Enter')
  }

  return {
    старт: async () => {},
    'синхронизация без изменений': () => main(() => window.__main.sync()),
    'чужая правка названия': () =>
      main(() =>
        window.__main.change(({ tasks }) => (tasks.find(({ id }) => id === 't2').title += '!')),
      ),
    'выбрать задачу': () => open('t7'),
    'отметить задачу': () => mark('t5'),
    'скрыть боковую панель': () => page.locator('.sidebar-toggle').click(),
    'вернуть боковую панель': () => page.locator('.sidebar-toggle').click(),
    'раскрыть подзадачи': () =>
      row('t1')
        .getByRole('button', { name: /Подзадачи/ })
        .click(),
    'отметить подзадачу': () => mark('s1'),
    'выбрать подзадачу': () => open('s2'),
    'к родителю': () => inspector.locator('.subtask-path button').click(),
    'отметить подзадачу в деталях': () => inspector.getByRole('checkbox').nth(1).click(),
    'открыть подзадачу из деталей': () =>
      inspector.getByRole('button', { name: 'Открыть подзадачу Подзадача А' }).click(),
    'ошибка отметки': async () => {
      await fail('mark')
      await mark('t9')
    },
    'повторить отметку': async () => {
      await fail(null)
      await mark('t9')
    },

    'новое название': async () => {
      await open('t11')
      await title.fill('Новое имя')
      await press('Enter')
    },
    'пустое название держит': async () => {
      await title.fill(' ')
      await goTo('Входящие')
    },
    'отменить правку': () => inDetails('Отменить правку').click(),
    'ошибка названия держит': async () => {
      await fail('rename')
      await title.fill('Другое имя')
      await row('t15').locator('.task-open').click()
    },
    'повторить название': async () => {
      await fail(null)
      await inDetails('Повторить').click()
    },
    'задачу переименовали во время правки': async () => {
      await title.fill('Моё имя')
      await main(() =>
        window.__main.change(({ tasks }) => {
          const own = tasks.find(({ id }) => id === 't11')
          own.title = 'Чужое имя'
          own.revision += 1
        }),
      )
      await pause()
      await press('Enter')
    },
    'название уходит вместе с выбором': async () => {
      await title.fill('Последнее имя')
      await row('t15').locator('.task-open').click()
    },
    приоритет: async () => {
      await inDetails(/риоритет/)
        .first()
        .click()
      await page.getByRole('menuitemradio').nth(1).click()
    },
    'ошибка приоритета': async () => {
      await fail('priority')
      await inDetails(/риоритет/)
        .first()
        .click()
      await page.getByRole('menuitemradio').nth(3).click()
    },
    проект: async () => {
      await fail(null)
      await inspector.locator('.project-value').click()
      await pickMenu('Работа')
    },
    'отказ проекта': async () => {
      await fail('project', 'Проект в архиве. Восстановите его, чтобы изменить задачу.')
      await inspector.locator('.project-value').click()
      await pickMenu('Дом')
    },
    метка: async () => {
      await fail(null)
      await inDetails('Метка').click()
      await page.getByRole('option', { name: 'срочно' }).click()
      await press('Escape')
    },
    'ошибка метки': async () => {
      await fail('label')
      await inDetails('Убрать метку срочно').click()
    },
    заметка: async () => {
      await fail(null)
      await note.click()
      await page.keyboard.type('Взять чертежи')
      await pause(900)
    },
    'ошибка заметки': async () => {
      await fail('note')
      await note.click()
      await page.keyboard.type('!')
      await pause(900)
    },
    'повторить заметку': async () => {
      await fail(null)
      await inDetails('Повторить').click()
    },
    'новая подзадача': async () => {
      await inspector.getByLabel('Новая подзадача').fill('Замерить')
      await press('Enter')
    },
    расписание: () => pickDay('Завтра'),
    'отменить перенос': undo,
    'ошибка расписания': async () => {
      await fail('schedule')
      await pickDay('Завтра')
    },
    'закрыть расписание': async () => {
      await fail(null)
      await press('Escape')
    },
    'закрыть детали': () => inDetails('Закрыть панель').click(),
    'открыть детали': () => open('t21'),
    'Escape в деталях': () => press('Escape'),

    'быстрая задача': async () => {
      await line.fill('Купить хлеб')
      await press('Enter')
    },
    'отменить быструю задачу': undo,
    'повторный Enter': async () => {
      await slow(150)
      await line.fill('Купить молоко')
      await press('Enter')
      await press('Enter')
      await pause(250)
    },
    'следующее название во время записи': async () => {
      await line.fill('Первая')
      await press('Enter')
      await line.fill('Вторая')
      await press('Enter')
      await pause(500)
    },
    'название остаётся в строке': async () => {
      await line.fill('Третья')
      await press('Enter')
      await line.fill('Четвёртая')
      await pause(250)
    },
    'ошибка быстрой задачи': async () => {
      await slow(0)
      await fail('create')
      await press('Enter')
    },
    'строка переживает смену списка': async () => {
      await goTo('Входящие')
      await pause()
      await goTo('Сегодня')
    },
    'строка переживает смену модуля': async () => {
      await module('Календарь')
      await pause()
      await module('Задачи')
    },
    'ошибка названия переживает смену списка': async () => {
      await line.fill('Д'.repeat(600))
      await press('Enter')
      await goTo('Выполненные')
      await pause()
      await goTo('Сегодня')
    },
    'очистить строку': async () => {
      await fail(null)
      await line.click()
      await press('Escape')
    },
    'задача уходит в другой список': async () => {
      await goTo('Все задачи')
      await line.fill('На потом')
      await press('Enter')
    },

    'открыть форму': () => press('Meta+n'),
    'набрать название в форме': () => newTitle.pressSequentially('Собрать макет'),
    'поля формы': async () => {
      await inDetails(/риоритет/)
        .first()
        .click()
      await page.getByRole('menuitemradio').nth(1).click()
      await inspector.locator('.project-value').click()
      await pickMenu('Дом')
      await inspector.getByLabel('Новая подзадача').fill('Черновик')
      await press('Enter')
      await note.click()
      await page.keyboard.type('С размерами')
      await pause(700)
    },
    'закрыть форму': () => inDetails('Закрыть').last().click(),
    'черновик после смены списка': async () => {
      await goTo('Входящие')
      await pause()
      await press('Meta+n')
    },
    'форма при смене списка': () => goTo('Сегодня'),
    'черновик после смены модуля': async () => {
      await module('Календарь')
      await pause()
      await page.locator('.title-add').click()
    },
    'назад с черновиком': async () => {
      await module('Задачи')
      await pause()
      await press('Meta+n')
    },
    'ошибка записи черновика': async () => {
      await fail('saveDraft')
      await newTitle.fill('Собрать новый макет')
    },
    'выход спрашивает о черновике': () => main(() => window.__main.leave()),
    'остаться с черновиком': () => page.getByRole('button', { name: 'Остаться' }).click(),
    'повторить запись черновика': async () => {
      await fail(null)
      await inDetails('Повторить').click()
    },
    'отказ создания': async () => {
      await fail('createFromDraft')
      await inDetails('Создать задачу').click()
    },
    'повторить создание': async () => {
      await slow(150)
      await fail(null)
      await newTitle.click()
      await press('Enter')
      await press('Enter')
      await pause(250)
    },
    'отменить создание': async () => {
      await slow(0)
      await undo()
    },
    'удалить черновик': async () => {
      await press('Meta+n')
      await newTitle.fill('Лишнее')
      await inDetails('Удалить черновик').click()
      await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click()
    },
    'закрыть пустую форму': () => press('Escape'),

    'список проекта': () => goTo('Работа'),
    входящие: () => goTo('Входящие'),
    выполненные: () => goTo('Выполненные'),
    'снять отметку': () => mark('t5'),
    'все задачи': () => goTo('Все задачи'),
    'найти задачу': () => search('Задача 23'),
    'найти подзадачу': () => search('Подзадача Б'),
    'найти в архиве': () => search('Старая'),
    'назад ко всем': () => goTo('Все задачи'),

    'удалить задачу': async () => {
      await open('t13')
      await inDetails('Удалить задачу').click()
    },
    'ошибка отмены удаления': async () => {
      await fail('restore')
      await undo()
    },
    'отменить удаление': async () => {
      await fail(null)
      await undo()
    },
    'ошибка удаления': async () => {
      await fail('delete')
      await open('t17')
      await inDetails('Удалить задачу').click()
    },
    'удалить подзадачу': async () => {
      await fail(null)
      await open('t1')
      await inDetails('Открыть подзадачу Подзадача А').click()
      await inDetails('Удалить подзадачу').click()
    },
    удалённые: async () => {
      await goTo('Все задачи')
      await open('t17')
      await inDetails('Удалить задачу').click()
      await pause()
      await goTo('Удалённые')
    },
    'восстановить в деталях': () => inDetails('Восстановить').click(),

    'запустить секундомер': async () => {
      await goTo('Все задачи')
      await open('t19')
      await inDetails('Фокус').click()
      await page.getByRole('menuitem', { name: 'Секундомер' }).click()
    },
    'удаление спрашивает о сессии': () => inDetails('Удалить задачу').click(),
    'не удалять': () => page.getByRole('button', { name: 'Отмена' }).click(),
    'к задаче сессии': async () => {
      await open('t21')
      await inDetails('Фокус').click()
      await page.getByRole('menuitem', { name: 'К текущей задаче' }).click()
    },
    'остановить и удалить': async () => {
      await inDetails('Удалить задачу').click()
      await page.getByRole('button', { name: 'Остановить и удалить' }).click()
    },

    'меню инструментов в строке': () =>
      row('t3')
        .getByRole('button', { name: /Инструменты времени/ })
        .click(),
    'закрыть меню инструментов': () => press('Escape'),
    'меню инструментов с клавиатуры': async () => {
      await row('t25').locator('.task-open').focus()
      await press('Tab')
      await press('Enter')
    },
    'секундомер из строки': () => page.getByRole('menuitem', { name: 'Секундомер' }).click(),
    календарь: () => module('Календарь'),
    'задача календаря': () => page.locator('.calendar-side-task').first().click(),
    'назад к задачам': () => module('Задачи'),
    'модуль фокуса': () => module('Фокус'),
    отчёт: () => module('Отчёт'),
    'снова задачи': () => module('Задачи'),

    'узкое окно': () => page.setViewportSize({ width: 900, height: 900 }),
    'детали в узком окне': () => open('t23'),
    'назад из деталей': () => inDetails('Назад').click(),
    'форма в узком окне': () => press('Meta+n'),
    'список вместо формы': async () => {
      await goTo('Входящие')
      await pause()
      await page.setViewportSize({ width: 1400, height: 1000 })
    },

    'место не читается': () => main(() => window.__main.change((data) => (data.unreadable = true))),
    'открыть заново': async () => {
      await main(() => window.__main.prepare((data) => (data.unreadable = false)))
      await page.locator('.read-error').getByRole('button', { name: 'Повторить' }).click()
    },
  }
}

/** «Календарь»: the days, the open day and the tasks without one. */
function calendarSteps(page) {
  const { main, fail, slow, pause, press, module, undo, pickDay, inspector, inDetails } =
    handsOf(page)
  let days
  const dayOf = async (name) => {
    days ??= await main(() => {
      const { today, near, far, outside } = window.__main
      return { today, near, far, outside }
    })
    return page.locator(`.month-day[data-day="${days[name]}"]`)
  }
  const group = (name) => page.locator('.calendar-group', { hasText: name })
  const preview = (id) => page.locator(`.calendar-layout [data-task-id="o-${id}"]`)
  const centre = async (locator) => {
    const { x, y, width, height } = await locator.boundingBox()
    return [x + width / 2, y + height / 2]
  }
  /** Takes a task with the mouse and holds it over a place. */
  async function drag(id, place) {
    await preview(id).scrollIntoViewIfNeeded()
    await page.mouse.move(...(await centre(preview(id))))
    await page.mouse.down()
    const [x, y] = await centre(await place)
    await page.mouse.move(x - 5, y, { steps: 4 })
    await page.mouse.move(x, y)
  }
  async function drop(id, place) {
    await drag(id, place)
    await page.mouse.up()
  }
  const inHeading = (name) => page.locator('.calendar-heading').getByRole('button', { name })
  const row = (id) => page.locator(`.calendar-day-list [data-task-id="o-${id}"]`)
  const mark = (id) => row(id).getByRole('checkbox').click()
  return {
    старт: async () => {},
    'синхронизация без изменений': () => main(() => window.__main.sync()),
    'чужая правка названия': () =>
      main(() =>
        window.__main.change(({ tasks }) => (tasks.find(({ id }) => id === 't3').title += '!')),
      ),
    'чужая правка метки': () =>
      main(() => window.__main.change(({ labels }) => (labels[0].name = 'очень срочно'))),
    'чужая отметка': () =>
      main(() => window.__main.change(({ marks }) => (marks['o-t10'].completed = true))),
    'перенести на день': async () => drop('t3', dayOf('far')),
    'отменить перенос': undo,
    'из «Без даты» на день': async () => drop('t2', dayOf('far')),
    'обратно без даты': async () => drop('t2', group('Без даты').locator('h2')),
    'на тот же день': async () => drop('t5', dayOf('near')),
    'над днём': async () => drag('t5', dayOf('far')),
    'Escape бросает': async () => {
      await press('Escape')
      await page.mouse.up()
    },
    'неделя не идёт на чужой день': async () => drag('week', dayOf('outside')),
    'отпустить над чужим днём': () => page.mouse.up(),
    'перенос на глазах у другого устройства': async () => {
      await drag('t5', dayOf('far'))
      await main(() =>
        window.__main.change(({ marks }) => (marks['o-t5'].scheduledOn = window.__main.outside)),
      )
      await pause()
      await page.mouse.up()
    },
    'ошибка переноса': async () => {
      await fail('move')
      await slow(80)
      await drop('t5', dayOf('far'))
      await pause(120)
    },
    'отказ переноса': async () => {
      await fail('move', 'Проект в архиве. Восстановите его, чтобы изменить задачу.')
      await drop('t5', dayOf('far'))
      await pause(120)
    },
    'повторить перенос': async () => {
      await fail(null)
      await slow(0)
      await drop('t5', dayOf('far'))
    },

    'открыть задачу дня': () => preview('t1').click(),
    'отметить в деталях': () => inspector.getByRole('checkbox').first().click(),
    'перенести «Расписанием»': () => pickDay('Завтра'),
    'отменить «Расписание»': undo,
    'ошибка «Расписания»': async () => {
      await fail('schedule')
      await pickDay('Завтра')
    },
    'закрыть «Расписание»': async () => {
      await fail(null)
      await press('Escape')
    },
    'закрыть детали': () => inDetails('Закрыть панель').click(),
    'задача недели': () => preview('week').click(),
    'закрыть неделю': () => press('Escape'),

    'показывать выполненные': () => page.getByLabel('Показывать выполненные').click(),
    'не показывать выполненные': () => page.getByLabel('Показывать выполненные').click(),
    'свернуть «Без даты»': () => group('Без даты').locator('h2 button').click(),
    'развернуть «Без даты»': () => group('Без даты').locator('h2 button').click(),
    'ещё без даты': () => group('Без даты').locator('.month-more').click(),
    'следующий месяц': () => inHeading('Следующий месяц').click(),
    'месяц назад': () => inHeading('Предыдущий месяц').click(),
    'пустой месяц': async () => {
      await inHeading('Предыдущий месяц').click()
      await pause()
      await inHeading('Предыдущий месяц').click()
    },
    'к сегодня': () => inHeading('Сегодня').click(),

    'открыть день': async () => (await dayOf('near')).locator('.month-date').click(),
    'чужая правка в дне': () =>
      main(() =>
        window.__main.change(({ tasks }) => (tasks.find(({ id }) => id === 't1').title += '!')),
      ),
    'раскрыть подзадачи дня': () =>
      row('t1')
        .getByRole('button', { name: /Подзадачи/ })
        .click(),
    'отметить подзадачу дня': () => mark('s1'),
    'открыть подзадачу дня': () => row('s2').locator('.task-open').click(),
    'к родителю в дне': () => inspector.locator('.subtask-path button').click(),
    'детали уходят из дня': () => press('Escape'),
    'ошибка отметки в дне': async () => {
      await fail('mark')
      await mark('t1')
    },
    'отметить в дне': async () => {
      await fail(null)
      await mark('t1')
    },
    'отметить последнюю': async () => {
      await mark('s2')
      await pause()
      if (await row('t3').isVisible()) await mark('t3')
    },
    'добавить в день': () => page.getByRole('button', { name: 'Добавить задачу' }).last().click(),
    'создать в дне': async () => {
      await inspector.getByLabel('Название', { exact: true }).fill('На этот день')
      await press('Enter')
    },
    'закрыть созданную': () => press('Escape'),
    'к месяцу': () => inHeading('К месяцу').click(),
    'открыть день с «Ещё»': async () => (await dayOf('today')).locator('.month-more').click(),
    'снова к месяцу': () => inHeading('К месяцу').click(),
    'неделя на свой день': async () => {
      const monday = await main(() => {
        let day = null
        window.__main.change(({ marks, tasks }) => {
          day = marks['o-week'].scheduledOn = tasks.find(({ id }) => id === 'week').monday
        })
        return day
      })
      await pause()
      // By its day: on a Monday the task is under «Ещё N» of today.
      await page.locator(`[data-day="${monday}"] .month-date`).click()
    },
    'пропустить неделю в дне': async () => {
      await row('week')
        .getByRole('button', { name: /Инструменты времени/ })
        .click()
      await page.getByRole('menuitem', { name: 'Пропустить неделю' }).click()
    },
    'из дня к задачам': () => module('Задачи'),
    'назад в день': () => module('Календарь'),
    'календарь не читается': () =>
      main(() => window.__main.change((data) => (data.unreadable = true))),
    'календарь открыть заново': async () => {
      await main(() => window.__main.prepare((data) => (data.unreadable = false)))
      await page.locator('.read-error').getByRole('button', { name: 'Повторить' }).click()
    },
  }
}

/** «Фокус», the shelf of the session, the settings of the pomodoro and «Настройки». */
function focusSteps(page) {
  const { main, fail, slow, pause, press, goTo, module, inspector, dialog, inDialog, inDetails } =
    handsOf(page)
  const card = page.locator('.focus-card')
  const inCard = (name) => card.getByRole('button', { name, exact: true })
  const shelf = page.locator('.focus-shelf')
  const inShelf = (name) => shelf.getByRole('button', { name, exact: true })
  const tool = (name) => card.getByRole('radio', { name }).or(card.getByRole('button', { name }))
  const chooseTask = async (name) => {
    await card.getByRole('button', { name: /Задача для фокуса/ }).click()
    await page.getByRole('menuitemradio', { name, exact: true }).click()
  }
  const work = () => dialog.getByRole('spinbutton').nth(1)
  const name = () => dialog.getByLabel('Имя профиля')
  const row = (id) => page.locator(`.task-list [data-task-id="o-${id}"]`)
  const settings = () => main(() => window.__main.askSettings())
  return {
    старт: async () => {},
    'чужая правка названия': () =>
      main(() =>
        window.__main.change(({ tasks }) => (tasks.find(({ id }) => id === 't3').title += '!')),
      ),
    'открыть параметры': () => inCard('Параметры').click(),
    'неверное число': async () => {
      await work().fill('0')
      await press('Enter')
    },
    'ошибка параметров': async () => {
      await fail('savePlan')
      await work().fill('50')
      await press('Enter')
    },
    'сохранить параметры': async () => {
      await fail(null)
      await press('Enter')
    },
    'ошибка сброса цикла': async () => {
      await fail('resetCycle')
      await card.locator('.cycle-reset').click()
    },
    'сбросить цикл дважды': async () => {
      await fail(null)
      await slow(400)
      await card.locator('.cycle-reset').click()
      await pause()
      await press('Enter')
      await pause(450)
      await slow(0)
    },
    'выбрать задачу': () => chooseTask('Задача 3!'),
    'параметры задачи': async () => {
      await inCard('Параметры').click()
      await work().fill('40')
      await press('Enter')
    },
    'выбранную задачу отметили': () =>
      main(() => window.__main.change(({ marks }) => (marks['o-t3'].completed = true))),
    секундомер: () => tool('Секундомер').click(),
    'ошибка запуска': async () => {
      await fail('startSession')
      await inCard('Начать').click()
    },
    'отказ запуска': async () => {
      await fail('startSession', 'Уже идёт сессия. Сначала остановите её.')
      await inCard('Начать').click()
    },
    запуск: async () => {
      await fail(null)
      await slow(400)
      await inCard('Начать').click()
      await press('Enter')
      await pause(450)
      await slow(0)
    },
    продолжить: () => inShelf('Продолжить').click(),
    пауза: () => inShelf('Пауза').click(),
    'Mac проснулся': () => main(() => window.__main.resume()),
    'ошибка записи сессии': async () => {
      await fail(['changeSession', 'saveSession'])
      await inShelf('Продолжить').click()
    },
    'повтор записи не удался': () => shelf.getByRole('button', { name: 'Повторить' }).click(),
    'повторить запись': async () => {
      await fail(null)
      await card.getByRole('button', { name: 'Повторить' }).click()
    },
    стоп: () => inCard('Стоп').click(),
    'помодоро задачи': async () => {
      await tool('Помодоро').click()
      await chooseTask('Задача 4')
      await inCard('Начать').click()
    },
    'изменить остаток': async () => {
      await shelf.getByRole('button', { name: 'Изменить оставшееся время' }).click()
      await page.getByRole('button', { name: 'Прибавить минуту' }).click()
      await page.getByRole('button', { name: 'Применить' }).click()
    },
    'ошибка остатка': async () => {
      await fail('adjustSession')
      await card.getByRole('button', { name: 'Изменить оставшееся время' }).click()
      await page.getByRole('button', { name: 'Применить' }).click()
      await pause(120)
    },
    'полка в задачах': async () => {
      await fail(null)
      await module('Задачи')
    },
    'задача сессии отмечена': () => row('t4').getByRole('checkbox').click(),
    'полка открывает фокус': () => shelf.locator('.focus-owner').click(),
    'полка в календаре': () => module('Календарь'),
    'стоп с полки': () => inShelf('Стоп').click(),

    'свои параметры в деталях': async () => {
      await module('Задачи')
      await goTo('Все задачи')
      await row('t7').locator('.task-open').click()
      await pause()
      await inspector.getByText('Свои', { exact: true }).click()
    },
    'изменить свои параметры': async () => {
      await inDetails('Изменить…').click()
      await work().fill('30')
      await press('Enter')
    },
    'ошибка своих параметров': async () => {
      await fail('taskPlan')
      await inspector.getByText('Общие', { exact: true }).click()
    },
    'другая задача': async () => {
      await fail(null)
      await row('t9').locator('.task-open').click()
    },
    'настроить помодоро': async () => {
      await row('t7')
        .getByRole('button', { name: /Инструменты времени/ })
        .click()
      await page.getByRole('menuitem', { name: 'Настроить помодоро…' }).click()
    },
    'помодоро не началось': async () => {
      await fail('startSession')
      await work().fill('35')
      await press('Enter')
    },
    'начать настроенное': async () => {
      await fail(null)
      await press('Enter')
    },
    'стоп настроенного': () => inShelf('Стоп').click(),
    'закрыть настройку': async () => {
      await row('t7')
        .getByRole('button', { name: /Инструменты времени/ })
        .click()
      await page.getByRole('menuitem', { name: 'Настроить помодоро…' }).click()
      await dialog.waitFor()
      await press('Escape')
    },
    'инструменты новой задачи': () => press('Meta+n'),
    'закрыть новую задачу': () => press('Escape'),

    'открыть настройки': settings,
    'имя с другого устройства': () =>
      main(() =>
        window.__main.change((data) => {
          data.profile = { ...data.profile, name: 'Айгерим', revision: 2 }
        }),
      ),
    'набрать имя': () => name().pressSequentially(' С'),
    'другое имя не мешает': () =>
      main(() =>
        window.__main.change((data) => {
          data.profile = { ...data.profile, name: 'Гера', revision: 3 }
        }),
      ),
    'закрыть без имени': () => press('Escape'),
    'набранное имя забыто': settings,
    'слишком длинное имя': () => name().fill('я'.repeat(49)),
    'ошибка имени': async () => {
      await fail('profileName')
      await name().fill('Айка')
      await press('Enter')
    },
    'правка убирает ошибку': () => name().pressSequentially('!'),
    'сохранить имя': async () => {
      await fail(null)
      await press('Enter')
    },
    'имя сохранено': settings,
    'сменить тему': () => dialog.getByText('Тёмная', { exact: true }).click(),
    'ошибка темы': async () => {
      await fail('theme')
      await dialog.getByText('Светлая', { exact: true }).click()
    },
    'помодоро в настройках': async () => {
      await fail(null)
      await inDialog('Параметры помодоро…').click()
    },
    'сохранить помодоро в настройках': async () => {
      await work().fill('45')
      await press('Enter')
    },
    'имя с конфликтом': () =>
      main(() =>
        window.__main.change((data) => {
          data.profile = { ...data.profile, delivery: { state: 'conflict' } }
        }),
      ),
    'сохранить имя после конфликта': () => inDialog('Сохранить').click(),
    'войти из настроек': async () => {
      await settings()
      await pause()
      await inDialog('Войти').click()
    },
    'закрыть вход': () => press('Escape'),
    'имя не читается': async () => {
      await main(() => window.__main.change((data) => (data.profile = null)))
      await settings()
    },
  }
}

/** ⌘K: what is found, an answer that comes late, a failure and the way to every task. */
function searchSteps(page) {
  const { main, fail, slow, pause, press, goTo } = handsOf(page)
  const field = page.getByLabel('Найти задачу')
  const delay = (searchDelays) =>
    main((next) => Object.assign(window.__main, { searchDelays: next }), searchDelays)
  return {
    старт: async () => {},
    'открыть поиск': () => press('Meta+k'),
    'набрать запрос': () => field.fill('Задача 2'),
    вниз: async () => {
      await press('ArrowDown')
      await press('ArrowDown')
    },
    'прежнее остаётся, пока читается следующее': async () => {
      await delay({ 'Задача 23': 2000 })
      await field.fill('Задача 23')
      await pause(100)
    },
    'ответ старого запроса опоздал': async () => {
      await delay({ 'Задача 1': 200 })
      await field.fill('Задача 1')
      await pause(30)
      await field.fill('Задача 20')
      await pause(300)
    },
    'Enter ждёт ответа': async () => {
      await delay({ 'Задача 21': 150 })
      await field.fill('Задача 21')
      await press('Enter')
      await pause(250)
    },
    'поиск начинается заново': async () => {
      await delay({})
      await press('Meta+k')
    },
    'чужая правка обновляет поиск': async () => {
      await field.fill('Задача 24')
      await pause()
      await main(() =>
        window.__main.change(({ tasks }) => (tasks.find(({ id }) => id === 't24').title += '!')),
      )
    },
    'найденное удалили': () =>
      main(() =>
        window.__main.change(
          ({ tasks }) => (tasks.find(({ id }) => id === 't24').deletedAt = '2026-12-24T10:00:00Z'),
        ),
      ),
    'ошибка поиска': async () => {
      await fail('search')
      await field.fill('Задача 25')
    },
    'повтор не удался': () =>
      page.getByRole('dialog').getByRole('button', { name: 'Повторить' }).click(),
    'повторить поиск': async () => {
      await fail(null)
      await page.getByRole('dialog').getByRole('button', { name: 'Повторить' }).click()
    },
    'обновить не удалось': async () => {
      await fail('search')
      await main(() => window.__main.sync())
    },
    'обновить удалось': async () => {
      await fail(null)
      await main(() => window.__main.sync())
    },
    'ничего не найдено': () => field.fill('Нет такой'),
    'Escape очищает': () => press('Escape'),
    'Escape закрывает': () => press('Escape'),
    'искать во всех': async () => {
      await goTo('Входящие')
      await press('Meta+k')
      await field.fill('Старая')
      await pause()
      await press('Enter')
    },
    'открыть архивную': () => press('Enter'),
    'закрытый поиск не отвечает': async () => {
      await delay({ 'Задача 2': 150 })
      await press('Meta+k')
      await field.fill('Задача 2')
      await press('Enter')
      await page.getByRole('button', { name: 'Закрыть поиск' }).click()
      await pause(250)
      await slow(0)
    },
  }
}

/** The sign-in, the registration, a new password and the sign-out. */
function accountSteps(page) {
  const { main, fail, slow, pause, press, dialog, inDialog } = handsOf(page)
  const email = dialog.getByLabel('Email')
  const password = dialog.locator('input[type=password]')
  const code = dialog.getByLabel('Код')
  const openAccount = (name) =>
    page.locator('.top-actions').getByRole('button', { name, exact: true }).click()
  const change = (values) =>
    main((next) => window.__main.change((data) => Object.assign(data, next)), values)
  const enter = async (address, secret) => {
    await email.fill(address)
    await password.fill(secret)
    await press('Enter')
  }
  return {
    старт: async () => {},
    'открыть вход': () => openAccount('Войти'),
    'неверный пароль': () => enter('user@steady.test', 'не тот'),
    'ошибка входа': async () => {
      await fail('signIn')
      await password.fill('верный пароль')
      await press('Enter')
    },
    'вход идёт': async () => {
      await fail(null)
      await slow(2000)
      await password.fill('верный пароль')
      await press('Enter')
      await pause(100)
    },
    'закрыть во время входа': () => press('Escape'),
    вошёл: () => pause(1900),
    'аккаунт открыт': async () => {
      await slow(0)
      await openAccount('Аккаунт')
    },
    'выйти с неотправленными': async () => {
      await change({ unsent: 3 })
      await inDialog('Выйти').click()
    },
    'остаться в аккаунте': () => inDialog('Отмена').click(),
    'ошибка выхода': async () => {
      await fail('signOut')
      await inDialog('Выйти').click()
      await pause()
      await inDialog('Выйти').click()
    },
    'выход удался': async () => {
      await fail(null)
      await openAccount('Аккаунт')
      await inDialog('Выйти').click()
      await pause()
      await inDialog('Выйти').click()
    },

    'создать аккаунт': async () => {
      await change({ unsent: 0 })
      await openAccount('Войти')
      await inDialog('Создать аккаунт').click()
    },
    'короткий пароль': () => enter('new@steady.test', 'мало'),
    'письмо не ушло': async () => {
      await fail('register')
      await password.fill('достаточно длинный')
      await press('Enter')
    },
    'слишком много писем': async () => {
      await fail(null)
      await enter('often@steady.test', 'достаточно длинный')
    },
    'письмо ушло': async () => {
      await email.fill('new@steady.test')
      await press('Enter')
    },
    'неверный код': async () => {
      await code.fill('111 111')
      await press('Enter')
    },
    'правка кода': () => press('Backspace'),
    'код не проверен': async () => {
      await fail('confirm')
      await code.fill('222222')
      await press('Enter')
    },
    'код принят': async () => {
      await fail(null)
      await press('Enter')
    },
    'новый аккаунт': () => openAccount('Аккаунт'),
    'выйти без вопросов': () => inDialog('Выйти').click(),

    'войти без подтверждения': async () => {
      await openAccount('Войти')
      await enter('new-other@steady.test', 'достаточно длинный')
    },
    'код принят, вход не удался': async () => {
      await fail('signIn')
      await code.fill('222222')
      await press('Enter')
    },
    'забыли пароль': async () => {
      await fail(null)
      await inDialog('Забыли пароль?').click()
    },
    'получить код': async () => {
      await email.fill('user@steady.test')
      await press('Enter')
    },
    'сменить пароль': async () => {
      await code.fill('222222')
      await password.fill('ещё длиннее пароль')
      await press('Enter')
    },
    'сессия завершилась': async () => {
      await change({
        account: { kind: 'signInRequired', id: 'account-old', email: 'old@steady.test' },
        unsent: 2,
      })
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
    },
    'войти в другой аккаунт': async () => {
      await openAccount('Войти')
      await enter('user@steady.test', 'верный пароль')
    },
    'остаться в прежнем': () => inDialog('Отмена').click(),
    'войти в другой после вопроса': async () => {
      await press('Enter')
      await pause()
      await inDialog('Войти').click()
    },
    'закрыть аккаунт': async () => {
      if (await dialog.isVisible()) await press('Escape')
    },
    'настройки из аккаунта': async () => {
      await openAccount('Аккаунт')
      await inDialog('Настройки…').click()
    },
    'выйти из настроек': async () => {
      await change({ unsent: 1 })
      await inDialog('Выйти').click()
    },
    'выйти всё равно': () => inDialog('Выйти').click(),
  }
}

/** A window without a space. */
function noSpaceSteps(page) {
  const { goTo, module } = handsOf(page)
  return {
    'без пространства': async () => {},
    'список без пространства': () => goTo('Входящие'),
    'календарь без пространства': () => module('Календарь'),
    'фокус без пространства': () => module('Фокус'),
    'отчёт без пространства': () => module('Отчёт'),
    'задачи без пространства': () => module('Задачи'),
    'панель без пространства': () => page.locator('.sidebar-toggle').click(),
  }
}

/** What is compared, each flow in a page of its own: where it begins and with how many tasks. */
export const flows = {
  tasks: { title: 'Задачи', stepsOf: taskSteps },
  calendar: { title: 'Календарь', module: 'calendar', stepsOf: calendarSteps },
  focus: { title: 'Фокус', module: 'focus', shows: '.focus-card', stepsOf: focusSteps },
  search: { title: 'Поиск', stepsOf: searchSteps },
  account: { title: 'Аккаунт', sizes: [10], stepsOf: accountSteps },
  noSpace: {
    title: 'Без пространства',
    ...{ sizes: [10], shows: '.sidebar-nav', stepsOf: noSpaceSteps },
  },
}
