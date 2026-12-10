# Все 15 архитектурных правил Open FEOD на примерах

21 ноября 2026. Для ESLint автор публикует `@o-feod/eslint-structure-plugin`, для Oxlint — `@o-feod/oxlint-structure-plugin`. В версии `0.1.7` оба пакета экспортируют один объект из 15 правил с префиксом `feod-structure/`. Для стека Steady с Oxc достаточно пакета для Oxlint. У правил нет автоматических исправлений. [Официальный каталог в проверенной ревизии](https://github.com/Sdju/feod/blob/54a39cd4a44fbd01620ac58a0367cc45af77c895/docs/linting/rules/index.md) · [ESLint](https://feod.dev/linting/eslint) · [Oxlint](https://feod.dev/linting/oxlint)

Исторические пути ниже, включая `TimeTools/modules/Focus` и `shared/ui/Button`, воспроизводят исходные примеры и стенд 21 ноября. В действующем профиле Steady используются прямые подмодули и пути в kebab-case, включая `time-tools/pomodoro` и `shared/ui/button`. [Профиль renderer](https://github.com/aokzhl/steady/blob/f6a5d82d8608d2ab4923339cc80ab9e2aab60a59/feod.profile.md)

Для каждого правила есть разрешённый импорт или файл, нарушение и пограничный случай. Прогон 21 ноября содержал 80 сценариев на **Oxlint 1.94.0** и **ESLint 9.39.5** с TypeScript-парсером. Для каждого фиксируются проверяемые файлы, конфигурация, точные ID и количество диагностик. В экспериментах с одним правилом можно увидеть причину ошибки, а при запуске полного пресета — её взаимодействие с другими правилами.

| Что подключено | Что именно включается |
| --- | --- |
| Статический `recommended` | Семь правил из первой таблицы. |
| Статический `strict` | Те же семь и `visibility-levels`. Ограничение глубины начинает действовать, когда заданы уровни. |
| `createConfig` или `configFromProject` | Берёт выбранный пресет и включает дополнительные проверки согласно политикам каждого корня. Семь правил из третьей таблицы в обоих статических пресетах выключены. |

В таблицах путь отсчитывается от `src/`, алиас `@/` указывает на него. Стрелка показывает импорт или реэкспорт из файла слева. Все цели импортов существуют, кроме специально описанного примера с отсутствующим публичным входом. Названия правил ведут в официальную документацию. [Конфигурация корней и политик](https://feod.dev/linting/configuration)

## Результаты эксперимента

В прогоне 21 ноября с Node.js 26.13.1 прошли все 44 допустимых варианта, а в 36 случаях с нарушениями линтеры выдали ожидаемые ошибки. Проверялись только правила FeOD. Конфигурация и команды для воспроизведения отдельных примеров приведены в [руководстве по Oxlint](../agents/frontend/linting.md#как-воспроизвести-опыт-21-ноября).

## Может ли кто-то импортировать внутренности Button

**Да, в стандартном `common` может.** В первом опыте три файла: `common/ui/Button.tsx`, `common/ui/buttonStyles.ts` и `pages/catalog.ts`. Страница импортирует и кнопку, и `buttonClass` напрямую. Весь каталог `src` проходит `recommended`. Стили и компонент лежат на одинаковой глубине, чтобы `no-common-deep` не влияло на ответ. После добавления `common/ui/index.ts` и перехода страницы на `@/common/ui` полный прогон получает **две** диагностики `no-common-index`: за посещённый индекс и за реэкспорт страницы через него. Относительный `export type … from '../common/ui/index'` тоже даёт ошибку. Она воспроизводится даже при запуске только на странице. [Обе ветви реализации правила](https://github.com/Sdju/feod/blob/54a39cd4a44fbd01620ac58a0367cc45af77c895/packages/eslint/src/rules/no-common-index.ts#L91-L128)

В архитектурном руководстве автор объясняет, почему рекомендует прямой импорт для маленького примитива в `common`, и показывает `@/common/ui/Button.vue`. Для связанного UI из нескольких файлов автор рассматривает отдельный UI-модуль. Руководство допускает архитектурное исключение для индексов, а поставляемый пресет выставляет правилу уровень `error`. [Пример компонента](https://github.com/Sdju/feod/blob/54a39cd4a44fbd01620ac58a0367cc45af77c895/docs/structure/_common/import-example.md) · [FAQ о common и UI](https://github.com/Sdju/feod/blob/54a39cd4a44fbd01620ac58a0367cc45af77c895/docs/structure/common.md#L114-L163)

Во втором опыте у `Button` есть `index.ts`, `Button.tsx`, `buttonStyles.ts` и вложенные файлы. Сегмент `shared/ui/index.ts` экспортирует `Button`. Одна конфигурация воспроизводит исходный рецепт от 21 ноября. Вторая дополнительно закрывает реализацию `Button` от соседей **внутри** Shared. В тот день дополнительный запрет проверялся как вариант для обсуждения.

| Кто и что импортирует | Стенд 21 ноября | С дополнительной границей Button |
| --- | --- | --- |
| Страница → `@/shared/ui` → публичный `Button` | Проходит | Проходит |
| Страница → `@/shared/ui/Button`, где также есть `index.ts` | `confine`, этот вход не опубликован для страниц | `confine` |
| Страница → `@/shared/ui/Button/buttonStyles` или соответствующий относительный путь | `confine` | Две диагностики `confine`, по одной за каждый нарушенный запрет |
| Соседний `Dialog` → `../Button/buttonStyles` | **Проходит** | **`confine`** |
| Соседний `Dialog` → `../Button` | Проходит | Проходит |
| Соседний `Dialog` → тип из `../Button/internal/theme` | Проходит | `confine` |
| Сам `Button.tsx` → `./buttonStyles` | Проходит | Проходит |
| Владелец явно реэкспортирует `buttonClass` через оба разрешённых входа, страница берёт его из `@/shared/ui` | Проходит | Проходит. Список экспортируемых символов определяет владелец API. |

В эксперименте с границей компонента в `extra.confine` добавлена следующая запись.

```json
{
  "name": "button-implementation",
  "targets": [
    "src/shared/ui/Button/!(index.ts)",
    "src/shared/ui/Button/*/**"
  ],
  "allowedIn": ["src/shared/ui/Button/**"]
}
```

Первая маска покрывает файлы рядом с публичным `index.ts`. Если оставить только её, импорт `../Button/buttonStyles` отклоняется, а `export type … from '../Button/internal/theme'` у соседа проходит. Вторая маска закрывает файлы в подкаталогах. С обеими масками отклоняется и импорт `../Button/internal/tokens`, разрешающийся во вложенный `index.ts`. Это ограничение отдельного компонента можно наложить поверх обычных связей между сегментами Shared. [Как confine сопоставляет цели](https://github.com/Sdju/feod/blob/54a39cd4a44fbd01620ac58a0367cc45af77c895/packages/eslint/src/rules/confine.ts)

## Семь правил в recommended и strict

| Правило | Вызывает ошибку | Проходит | Что меняет результат |
| --- | --- | --- | --- |
| [`layer-imports`](https://feod.dev/linting/rules/layer-imports) | `pages/report.ts → @/modules/TimeTools/read` | `pages/report.ts → @/modules/TimeTools`, чей `index.ts` экспортирует ту же функцию `read` | Страница может читать публичный API модуля. Правило также проверяет направление зависимости между слоями. Например, стандартный `common` вообще не может импортировать `TimeTools`, даже через его публичный вход. |
| [`no-common-index`](https://feod.dev/linting/rules/no-common-index) | Линтер посещает `common/date/index.ts`. Реэкспорт из `@/common/date`, который ведёт в этот файл, тоже даёт ошибку | Функция лежит в `common/date/formatDay.ts`, потребитель импортирует `@/common/date/formatDay` | Проверяет посещённый файл и путь импорта в слое с ролью `common`. Ошибку можно увидеть и при запуске только на потребителе. |
| [`no-common-deep`](https://feod.dev/linting/rules/no-common-deep) | `common/lib/date/formatDay.ts` | `common/date/formatDay.ts` | Стандартный `common.maxDepth` равен 1. Считаются промежуточные каталоги. С лимитом 2 первый путь тоже проходит. |
| [`no-zigzag-imports`](https://feod.dev/linting/rules/no-zigzag-imports) | Из `modules/Report/view.ts` импортируется `../TimeTools/read` | Из того же файла импортируется `../TimeTools` | Относительный путь пересёк границу владельца. Войти через публичный вход соседа допустимо. Если переписать приватный путь через алиас, его по-прежнему отклонит `layer-imports`. |
| [`no-unknown-files`](https://feod.dev/linting/rules/no-unknown-files) | `helpers/formatDay.ts` лежит внутри корня, но вне известных слоёв | `app/bootstrap.ts` принадлежит известному слою | По умолчанию проверяются посещённые файлы. `inventory.uncovered: true` также находит файл вроде `src/assets/logo.svg` за пределами слоёв при запуске на одном `src/app/entry.ts`. Явные корни и `ignore` задают область поиска. |
| [`no-submodule-of-submodule`](https://feod.dev/linting/rules/no-submodule-of-submodule) | `TimeTools/index.ts → ./modules/Focus/modules/History` | `TimeTools/index.ts → ./modules/Focus`, а `Focus/index.ts → ./modules/History` | При глубокой вложенности каждый родитель работает с непосредственным ребёнком. Структура каталогов одинакова в обоих примерах. `TimeTools` лежит в `src/modules/`. |
| [`pages-private-modules`](https://feod.dev/linting/rules/pages-private-modules) | `app/router.ts → ../pages/_report/table` | `app/router.ts → ../pages/report` | Префикс `_` обозначает приватную область страницы. Оба примера также проверены на полном `recommended` с самостоятельной публичной страницей. Для импорта из самой страницы есть тонкость, разобранная ниже. |

### Какие направления разрешены по умолчанию

У `layer-imports` два последовательных вопроса. Разрешено ли исходному слою обращаться к целевому? Если да, какой файл может служить точкой входа? Для примера, в стандартном фронтенде `modules → modules` разрешено, но в чужой модуль всё равно входят через его публичный API. Именованные импорты, реэкспорты и явно типовые импорты также подчиняются границам. [Матрица frontendLayers в исходниках](https://github.com/Sdju/feod/blob/54a39cd4a44fbd01620ac58a0367cc45af77c895/packages/config/src/modules/Layers/index.ts#L10-L16) · [Поддерживаемые формы зависимостей](https://feod.dev/linting/)

| Импортёр | Разрешённые целевые слои стандартного фронтенда |
| --- | --- |
| `app` | `app`, `pages`, `modules`, `common` |
| `pages` | `modules`, `common` |
| `modules` | `modules`, `common` |
| `common` | `common` |
| `global` | `app`, `pages`, `modules`, `common`, `global` |

**Два результата для одной приватной страницы.** Пусть `src/pages/report.ts` импортирует `./_report/table`. Отдельное `pages-private-modules` разрешает владельцу собственную область. При запуске полного `recommended` на этом же TypeScript-импорте срабатывает `layer-imports`, потому что стандартная матрица запрещает `pages → pages`. Поэтому проходящий фрагмент на странице документации конкретного правила ещё не гарантирует зелёный CI. Для Steady есть прямой путь — разместить предметную таблицу в `modules/report` и импортировать её публичный компонент из страницы. [Пример автора](https://feod.dev/linting/rules/pages-private-modules) · [Проверка в реализации](https://github.com/Sdju/feod/blob/54a39cd4a44fbd01620ac58a0367cc45af77c895/packages/eslint/src/rules/layer-imports.ts#L323-L329)

## Восьмое правило в strict

| Правило и условие | Вызывает ошибку | Проходит | Что меняет результат |
| --- | --- | --- | --- |
| [`visibility-levels`](https://feod.dev/linting/rules/visibility-levels), `levels: [{ name: 'router', visibility: 'default', maxDepth: 1 }]` | `app/entry.ts → ./router/guards/auth` | `app/entry.ts → ./router/routes`. Из самого `app/router/routes.ts` также проходит `./guards/auth` | Считаются сегменты после `router`, включая имя файла. Извне к `auth.ts` их два, к `routes.ts` — один. Изнутри того же каталога его ограничение снимается. |

Пустой `levels` оставляет глубокий импорт разрешённым даже в `strict`. И наоборот, один лишь список `levels` в `recommended` правило не активирует. Режим `open` снимает ограничение конкретного уровня. `transparent` исключает своё имя из подсчёта, но сохраняет собственный лимит, по умолчанию 0. Даже при лимите 1 внешний импорт `router/private.ts` проходит так же, как `router/routes.ts`. Для проверки перечня публичных входов нужна политика путей. [Описание режимов](https://feod.dev/linting/rules/visibility-levels)

## Семь правил, которые включает проект

Настройки в первом столбце относятся к проектному конфигу, который читает `configFromProject`. У правил для модулей требуется слой с ролью `modules`, у `global-files` — с ролью `global`. [Условия активации](https://github.com/Sdju/feod/blob/54a39cd4a44fbd01620ac58a0367cc45af77c895/docs/linting/rules/index.md)

| Правило и пример настройки | Вызывает ошибку | Проходит | Что меняет результат |
| --- | --- | --- | --- |
| [`global-files`](https://feod.dev/linting/rules/global-files), `globals.allowedFiles: ['**/*.d.ts']` | `global/clock.ts` | `global/types/window.d.ts` | Маска применяется к имени относительно глобального слоя. Какие локальные зависимости может импортировать такой файл, отдельно регулирует `globals.localImports` в `layer-imports`. |
| [`module-names`](https://feod.dev/linting/rules/module-names), `modules.forbiddenNames: ['utils']` | `modules/Report/modules/utils/format.ts` | `modules/Report/utils/format.ts` | В первом случае `utils` — имя вложенного модуля. Во втором это папка реализации `Report`. Сравнение точное и учитывает регистр, так что имя модуля `Utils` тоже проходит этот список. |
| [`module-entries`](https://feod.dev/linting/rules/module-entries), `modules.requirePublicEntry: true`, `publicEntries: ['index.ts']` внутри `modules` | У `modules/Report/` есть только `model.ts` | Рядом добавлен `index.ts` с `export { format } from './model'` | Проверяется наличие хотя бы одного допустимого входа на диске. Даже пустой `index.ts` удовлетворяет этому правилу. Имена и типы обещанных экспортов проверяют потребители и TypeScript. |
| [`no-module-cycles`](https://feod.dev/linting/rules/no-module-cycles), `cycles.modules: true` | `Report/summary.ts → TimeTools/index.ts` и `TimeTools/summary.ts → Report/index.ts` | Остаётся только первое направление | Граф объединяет файлы по владельцам. В примере оба `index.ts` экспортируют собственные константы. Файлового цикла нет, но получается `Report → TimeTools → Report`. |
| [`no-file-cycles`](https://feod.dev/linting/rules/no-file-cycles), `cycles.files: true` | Внутри `Report` файлы `table.ts` и `ranges.ts` взаимно импортируют значения | `table.ts → ranges.ts`, а `ranges.ts` самодостаточен | Оба файла принадлежат одному модулю. Такому циклу достаточно одного владельца. Явные зависимости только по типам в файловый граф не попадают. |
| [`large-files`](https://feod.dev/linting/rules/large-files), `extra.largeFiles: { thresholds: { default: 2 } }` | Три строки с завершающими переводами строк, записи в реестре нет | В том же файле две строки с переводами строк. Три также допустимы с зарегистрированными `ceiling: 3` и непустым `plan` | Здесь 2 — порог для маленького примера. При включении правила без переопределения порог равен 400. Версия 0.1.7 считает символы перевода строки. Когда файл уменьшился, требуется обновить или удалить запись в реестре. |
| [`confine`](https://feod.dev/linting/rules/confine), запись в `extra.confine` с `name: 'fs-adapter'`, `imports: ['node:**']`, `allowedIn: ['src/modules/FileSystem/**']` | `modules/Report/read.ts` реэкспортирует `readFile` из `'node:fs/promises'` | Та же строка в `modules/FileSystem/read.ts` | `imports` сравнивает текст пути. Написание `'fs/promises'` проходит эту конкретную маску. Для локальных файлов `targets` проверяет найденную цель и покрывает разные пути к ней. `literals` задаёт регулярные выражения для строк, `allowTypeImports` даёт исключение для явно типовых импортов. |

Оба графа циклов строятся в пределах одного настроенного корня. `cycles.types: 'include'` добавляет явные типовые связи в граф **модулей** с исключением для импорта модулем собственного предка. Для графа **файлов** эта настройка ничего не меняет. Анализ опирается на статически разрешимые импорты. При стандартной конфигурации вычисляемый путь или опечатка в локальном пути может пройти проверку границ. Для `layer-imports` есть отдельные переключатели `imports.computed: 'forbid'` и `imports.unresolved: 'forbid'`. [Граф модулей](https://feod.dev/linting/rules/no-module-cycles) · [Граф файлов](https://feod.dev/linting/rules/no-file-cycles) · [Резолвер и политики импортов](https://feod.dev/linting/rules/layer-imports)

## Как читать результат для Steady

| Договорённость renderer | Что даёт плагин и что остаётся проверить |
| --- | --- |
| Внешний код входит в подмодуль через родителя | В стандартной вложенности плагин распознаёт `parent/modules/child` и применяет политику `parent-only`. В принятой структуре `time-tools/pomodoro` проверка глубоких импортов защищает модуль от внешних обращений. Для родителя, соседа и `commons/` стенд отдельно проверяет пути через `confine`. |
| UI-компонент в Shared публикует свой вход | У слоя `shared` без роли `common` доступны публичные входы библиотек и компонентов. По принятой политике и страница, и диалог могут использовать `@/shared/ui/button`, а внутренние файлы кнопки открыты только ей самой. Это проверяется дополнительными ограничениями на цели импорта. |
| Продуктовый код в `modules`, `pages` собирает экраны | Линтер ловит запрещённую стрелку, например из модуля в страницу, и обход API. Если поместить весь расчёт помодоро в `pages/report.ts` и использовать только разрешённые импорты, по путям нельзя установить, кому должен принадлежать расчёт. Расположение предметных правил остаётся вопросом ревью. |
| Строгие `queryOptions`, отдельный DOM UI kit и открытые входы пакетов | Все 15 правил работают с путями, структурой, размерами файлов или графами. Фабрику `queryOptions` и inline-объект в вызове `useQuery` они не различают. Для этого нужны проверка формы вызова или ревью. Публичные импорты между пакетами дополнительно проверяются через реальные `package.json#exports` и резолвер клиента. |

Для обсуждения конфига наиболее существенны `layer-imports` с нашей матрицей, `module-entries`, обе проверки циклов и `confine` с перечнем публичных входов Shared. Эти настройки уже показаны в рецепте renderer. Выбор бюджета строк, запрещённых имён и лимитов глубины — самостоятельные решения. Конкретные пороги и имена из этого каталога служат примерами для проверки. [Профиль Steady](https://github.com/aokzhl/steady/blob/f6a5d82d8608d2ab4923339cc80ab9e2aab60a59/feod.profile.md) · [Проверяемый пример конфигурации и команды запуска Oxlint](../agents/frontend/linting.md)
