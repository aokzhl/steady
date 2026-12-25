// What the user does in both renderers. Each step begins where the one before has ended.

/** The steps for a page with the tasks of `fake-main.js`, by their names. */
export function stepsOf(page) {
  const main = (act, value) => page.evaluate(act, value)
  const fail = (fails, refusal = null) =>
    main((next) => Object.assign(window.__main, next), { fails, refusal })
  const slow = (delay) => main((next) => (window.__main.delay = next), delay)
  const pause = (ms = 60) => page.waitForTimeout(ms)
  const press = (key) => page.keyboard.press(key)

  const row = (id) => page.locator(`.task-list [data-task-id="o-${id}"]`)
  const mark = (id) => row(id).getByRole('checkbox').click()
  const open = async (id) => {
    await row(id).locator('.task-open').click()
    await pause()
  }
  const sidebar = page.locator('.sidebar')
  const goTo = (list) => sidebar.getByRole('button', { name: list, exact: true }).click()
  const module = (name) => page.locator('.rail').getByRole('button', { name, exact: true }).click()
  const inspector = page.locator('[data-inspector]')
  const title = inspector.locator('textarea')
  const inDetails = (name) => inspector.getByRole('button', { name })
  const notice = page.locator('.app-notice')
  const undo = () => notice.getByRole('button').click()
  const line = page.locator('.quick-add input')
  const newTitle = inspector.getByLabel('Название', { exact: true })
  const note = inspector.locator('.tiptap').last()
  const pickMenu = (name) => page.getByRole('menuitemradio', { name }).click()
  const pickDay = async (preset) => {
    await inDetails(/Расписание/)
      .first()
      .click()
    await page.locator('.schedule-popover').getByRole('button', { name: preset }).first().click()
    await page.locator('.schedule-popover').getByRole('button', { name: 'Готово' }).click()
  }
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

/** The same for a window without a space. */
export function stepsWithoutSpace(page) {
  const module = (name) => page.locator('.rail').getByRole('button', { name, exact: true }).click()
  const goTo = (list) =>
    page.locator('.sidebar').getByRole('button', { name: list, exact: true }).click()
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
