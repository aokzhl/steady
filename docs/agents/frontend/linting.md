# Проверка FeOD через Oxlint

Oxc выпускает Oxlint для проверки кода и Oxfmt для форматирования. Правила границ поставляет автор FeOD в `@o-feod/oxlint-structure-plugin`. Есть и пакет `@o-feod/eslint-structure-plugin` с общей реализацией правил. В официальном наборе FeOD перечислены эти два плагина. У найденного по имени `taglinter` проекта другая задача — поиск повторяющихся UID-меток в исходниках. [Пакеты Open FEOD](https://github.com/Sdju/feod/tree/54a39cd4a44fbd01620ac58a0367cc45af77c895/packages) · [Oxc](https://oxc.rs/) · [navrocky/taglinter](https://github.com/navrocky/taglinter)

## Проверить действующий профиль

При настройке линтера для Electron renderer проверь следующие границы. Действующие правила задаёт [`oxlint.renderer.config.mjs`](../../../frontend/apps/desktop/oxlint.renderer.config.mjs).

- В `src/shared/ui/<компонент>/` снаружи доступен только `index.ts`. Это относится и к соседним компонентам. Входы `shared/api` и `shared/lib/date` сохранены как отдельные библиотеки. Новый пакет Shared за пределами UI требует явного решения о его входе.
- У владельца в `src/modules/` дочерний каталог со своим `index.ts` получает границу подмодуля. Такое же правило действует на следующем уровне вложенности. `api`, `domain`, `model`, `pages`, `queries`, `service` и `ui` остаются сегментами по назначению. `commons` остаётся общей приватной частью детей. Произвольный каталог без `index.ts` считается внутренней группировкой. При выделении самостоятельного ребёнка добавь его публичный вход.
- Прямые импорты платформенных API, например `electron`, `node:fs/promises` и `fs/promises`, дают ошибку в renderer. Проверка относится к импортам, которые движок видит в исходниках. Подключение чужого пакета, способного транзитивно загрузить нативную зависимость, проверяй сборкой приложения. Разрешения конкретного действия проверяет владелец IPC-команды.

Проверь пару импортов в клиенте. Страница может получить диалог через `@/shared/ui/dialog`. Обращение из кнопки к внутреннему файлу диалога должно вызвать ошибку. Родитель может импортировать `./work-intervals`. Глубокий импорт расчёта из этого подмодуля и обращение из соседнего `pomodoro` должны вызвать ошибку.

## Исторический стенд 21 ноября 2026 года

Проверено 21 ноября 2026 года в отдельном пакете с Node 26.13.1, Oxlint 1.94.0 и плагином FeOD 0.1.7. У этой версии плагина peer-зависимость `oxlint: ^1.86.0`. Open FEOD находится в открытой бете, а Oxc обозначает API JavaScript-плагинов как alpha. При внедрении сверь версии, `exports`, `engines` и peer-зависимости с lockfile выбранного клиента. [Метаданные пакета 0.1.7](https://registry.npmjs.org/@o-feod%2foxlint-structure-plugin/0.1.7) · [Oxlint JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins)

В опыте 21 ноября проверялись вложенность upstream `parent/modules/child` и вход всего сегмента `shared/ui`. Пути с прописными буквами далее воспроизводят имена исходных фикстур. Для повторения того опыта в отдельном ESM-пакете используй следующие два файла. В примере `src/` — корень одного клиента. `shared/ui` и `shared/api` представляют сегменты, `shared/lib/date` — вход отдельной библиотеки. При подключении к приложению возьми его реальные пути и документированные входы Shared. [Действующая конфигурация renderer](../../../frontend/apps/desktop/oxlint.renderer.config.mjs)

```json
{
  "roots": { "src": {} },
  "rootDefault": {
    "aliasPrefix": "@",
    "aliasRoot": "src",
    "layers": {
      "app": { "role": "app", "imports": ["app", "pages", "modules", "shared"] },
      "pages": { "role": "pages", "imports": ["modules", "shared"] },
      "modules": { "role": "modules", "imports": ["modules", "shared"] },
      "shared": { "imports": ["shared"] }
    },
    "modules": { "publicEntries": ["index.ts"], "requirePublicEntry": true },
    "modulePages": true,
    "submodules": { "visibility": "parent-only", "parentImports": "public" },
    "cycles": { "modules": true, "files": true, "types": "include" },
    "extra": {
      "confine": [
        {
          "name": "shared-public-api",
          "targets": ["src/shared/!(ui/index.ts|api/index.ts|lib/date/index.ts)"],
          "allowedIn": ["src/shared/**"]
        }
      ]
    }
  }
}
```

Помести JSON в `feod.config.json` или используй тот же объект в `package.json#feod`. Выбери один источник. Маска Picomatch в `targets` охватывает файлы Shared, кроме перечисленных входов. `allowedIn` разрешает обращения к внутренним файлам из всего Shared. Одна маска покрывает настроенный alias, относительный путь и импорт каталога через его `index.ts`, если резолвер нашёл файл. Существование невостребованного `shared/index.ts` и состав экспортов публичных входов проверяй отдельно. `visibility-levels` ограничивает глубину, поэтому само по себе пропускает приватный файл на глубине разрешённого входа. При смене корня обнови маски и сопоставь alias с TypeScript и сборщиком. [Настройки корней](https://feod.dev/linting/configuration) · [Проверка разрешённой цели](https://feod.dev/linting/rules/confine) · [Ограничение глубины](https://feod.dev/linting/rules/visibility-levels)

```ts
// oxlint.config.ts
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'oxlint'
import { configFromProject } from '@o-feod/oxlint-structure-plugin/configs'

export default defineConfig(configFromProject({
  rootDir: fileURLToPath(new URL('.', import.meta.url)),
  preset: 'recommended',
}))
```

`configFromProject` читает JSON и регистрирует FeOD в `jsPlugins`. `layers` задаёт четыре слоя renderer. У `shared` разрешён импорт собственного слоя и отсутствует роль `common`, поэтому можно создавать вложенные файлы реализации и публичные `index.ts`. Если в существующей конфигурации `shared` получен переименованием каталога с ролью `common`, для этой же структуры придётся отключить `no-common-index` и `no-common-deep`. Опция `parent-only` закрывает публичный вход ребёнка, распознанного в каталоге `parent/modules/child`, от соседей и внешних потребителей. Сохраняй существующие плагины и правила клиента при объединении конфигураций. [Настройка Oxlint](https://feod.dev/linting/oxlint) · [Проверка index](https://feod.dev/linting/rules/no-common-index)

## Чем настройки стенда 21 ноября отличались от пресетов 0.1.7

`recommended` включает семь правил. Они проверяют направления импортов и входы модулей, запрещают `index.*` и ограничивают глубину в `common`, находят относительные импорты чужих внутренних файлов, файлы вне известных слоёв внутри корня, обращения к глубоким подмодулям и нарушения приватности страниц. `strict` дополнительно включает `visibility-levels`. Это правило ограничивает глубину импортов только для настроенного списка `levels`. Оба пресета проверяют статические импорты и реэкспорты, включая `import type` и `export type`. [Каталог правил](https://feod.dev/linting/rules/) · [Поддерживаемые формы импортов](https://feod.dev/linting/)

В описании архитектуры внешний потребитель обращается к подмодулю через API родителя. У плагина начальное значение `submodules.visibility` — `public`. В таблице `Parent` и `Other` — модули в `src/modules/`, а `A` и `B` — подмодули в `Parent/modules/`. У каждого есть `index.ts` и `private.ts`. [Архитектура подмодулей](https://feod.dev/structure/modules) · [Политики доступа](https://feod.dev/linting/configuration)

| Путь от файла импортёра к цели | `recommended` и `strict` без политик | С `parent-only` |
| --- | --- | --- |
| `Other/index.ts` → `@/modules/Parent` | Разрешён | Разрешён |
| `Other/index.ts` → `@/modules/Parent/modules/A`, либо `A/index.ts` → `../B` | Разрешён | Ошибка |
| `A/index.ts` → `../B/private`, включая импорт или реэкспорт типа | Ошибка | Ошибка |
| `Parent/index.ts` → `./modules/A` | Разрешён | Разрешён |
| `Parent/index.ts` → `./modules/A/private` | Ошибка | Ошибка |
| `A/index.ts` → `../../private` непосредственного родителя | Разрешён | Разрешён |
| `Parent/index.ts` → `./modules/A/modules/Leaf` | Ошибка | Ошибка |

В последней строке доступ к `Leaf` через два уровня запрещён. Его непосредственный родитель `A` может импортировать `./modules/Leaf`. Таблица относится к обычным подмодулям внутри одного корня. У сквозных модулей (`transitModules`) своя политика. [Правило глубины](https://feod.dev/linting/rules/no-submodule-of-submodule) · [Публичные входы и параметры](https://feod.dev/linting/rules/layer-imports)

## Политики, которые выбирает проект

- **Циклы.** В обоих стандартных пресетах проверки выключены. Пример Steady включает граф модулей и граф файлов в одном корне. При `cycles.types: "include"` граф модулей учитывает явные типовые связи, кроме ссылки модуля на собственного предка. Файловый граф учитывает только связи по значениям. Чисто типовые циклы внутри Shared и циклы между корнями требуют отдельной проверки графа. [Модульные циклы](https://feod.dev/linting/rules/no-module-cycles) · [Файловые циклы](https://feod.dev/linting/rules/no-file-cycles)
- **Страницы и публичные входы.** В примере `modulePages: true` позволяет входу владельца реэкспортировать свою страницу. Другие файлы получают ошибку при прямом импорте этой страницы. `modules.requirePublicEntry` проверяет наличие файла `index.ts` у модуля. [Ограничения страниц](https://feod.dev/linting/rules/layer-imports) · [Проверка наличия входа](https://feod.dev/linting/rules/module-entries)
- **Глобальные объявления и полифиллы.** В стандартном графе импорт `app → global` даёт ошибку. Учти это при переносе примера с полифиллом из руководства, где `app/entry.ts` явно импортирует файл глобального слоя. Обратное направление `global → публичный API модуля` проходит по умолчанию. Для ограничения исходящих локальных импортов служит `globals.localImports` со значениями `type-only` и `forbid`. [Пример полифилла](https://feod.dev/structure/global) · [Матрица плагина](https://feod.dev/linting/rules/layer-imports)
- **Пути и внешние пакеты.** Вычисляемый путь и неразрешённый локальный путь по умолчанию пропускаются. При необходимости включи `imports.computed: "forbid"` и `imports.unresolved: "forbid"`. Пакетный импорт и встроенный модуль Node не считаются отсутствующими локальными файлами. Для принятого ограничения на внешнюю зависимость используй `extra.confine` с маской спецификатора и разрешёнными файлами-импортёрами. Проверь реальные написания импорта в workspace, например `node:path` и имя пакета с подпутём. [Резолвер](https://feod.dev/linting/configuration) · [Ограничение импортов](https://feod.dev/linting/rules/confine)
- **Прикладные соглашения.** Ревью и тесты проверяют владельца состояния, назначение React-пропа и необходимость MobX ViewModel. Правило Steady о фабриках `queryOptions` проверяется при ревью или отдельным правилом для вызовов функций. Плагин FeOD проверяет пути импортов. Для него файл в `Parent/commons/` принадлежит родителю и может импортировать вход ребёнка даже с `parent-only`. [Семантика подмодулей](https://feod.dev/linting/rules/layer-imports)

## Как воспроизвести опыт 21 ноября

В пустом временном каталоге выполни команды ниже, затем сохрани в нём конфигурацию из начала справки. В рабочем клиенте используй его менеджер пакетов и lockfile.

```sh
npm init -y
npm pkg set type=module
npm install --save-dev --save-exact oxlint@1.94.0 @o-feod/oxlint-structure-plugin@0.1.7
```

Создай проходящий пример в этом временном пакете (Bash или Zsh).

```sh
mkdir -p src/pages src/modules/{Report,TimeTools/modules/{WorkIntervals,View}}
mkdir -p src/shared/{api,ui,lib/date/{internal,privateApi}}
printf '%s\n' "export type ResponseId = string" > src/shared/api/index.ts
printf '%s\n' "export type Precision = 'day'" "export const format = String" > src/shared/lib/date/internal/format.ts
printf '%s\n' "export { format } from './internal/format'" > src/shared/lib/date/index.ts
printf '%s\n' "export { format } from '../internal/format'" > src/shared/lib/date/privateApi/index.ts
printf '%s\n' "export { format as render } from '../lib/date/internal/format'" > src/shared/ui/render.ts
printf '%s\n' "export { render } from './render'" > src/shared/ui/index.ts
printf '%s\n' "export { render } from './ui'" > src/shared/index.ts
printf '%s\n' "export const end = 1" > src/modules/TimeTools/modules/WorkIntervals/private.ts
printf '%s\n' "export { end } from './private'" > src/modules/TimeTools/modules/WorkIntervals/index.ts
printf '%s\n' "export const viewName = 'view'" > src/modules/TimeTools/modules/View/index.ts
printf '%s\n' "export { end } from './modules/WorkIntervals'" > src/modules/TimeTools/index.ts
printf '%s\n' "export { end } from '@/modules/TimeTools'" "export type { ResponseId } from '@/shared/api'" > src/modules/Report/index.ts
printf '%s\n' "export { render } from '@/shared/ui'" "export { format } from '@/shared/lib/date'" > src/pages/report.ts
./node_modules/.bin/oxlint --config oxlint.config.ts --format json src
```

Ожидай код 0. В таблице пути импортёров указаны относительно `src/`. Для проверки направления достаточно строки `import '<цель>'` в файле-источнике. Добавляй по одной строке к проходящему примеру, повторяй команду Oxlint и убирай строку перед следующим прогоном.

| Импортёр | Цель | Ожидаемый результат |
| --- | --- | --- |
| `shared/ui/render.ts` | `../lib/date/internal/format` | 0, внутри Shared доступен файл другого сегмента |
| `pages/report.ts` | `@/shared/ui`, `@/shared/lib/date` | 0, оба входа опубликованы |
| `pages/report.ts` | `@/shared/lib/date/internal/format` или `export type { Precision } from '../shared/lib/date/internal/format'` | 1, `confine` в обоих случаях |
| `pages/report.ts` | `@/shared/lib/date/privateApi`, где существует собственный `index.ts` | 1, `confine` для неопубликованного входа |
| `pages/report.ts` | `@/shared`, где существует `shared/index.ts` | 1, `confine` для общего barrel |
| `shared/lib/date/read.ts` | `@/modules/TimeTools` | 1, `layer-imports` |
| `modules/TimeTools/index.ts` | `./modules/WorkIntervals` | 0, родитель видит ребёнка |
| `modules/TimeTools/index.ts` | `./modules/WorkIntervals/private` | 1, `layer-imports` даже для родителя |
| `modules/Report/index.ts` | `@/modules/TimeTools` | 0, опубликованный вход |
| `modules/Report/index.ts` или `modules/TimeTools/modules/View/index.ts` | `@/modules/TimeTools/modules/WorkIntervals` | 1, `layer-imports` |

При последнем запуске верни разрешённые импорты. Ожидай код 0 и ненулевое число проверенных файлов. Формат кода ошибки в JSON Oxlint 1.94.0 — `feod-structure(confine)` или `feod-structure(layer-imports)`. Если отрицательный пример проходит, проверь существование цели, `rootDir`, alias, маски и включённые правила.

**Для проверки циклов** свяжи два новых файла в `src/shared/lib/date/` взаимными импортами значений. Ожидай `no-file-cycles`. Затем используй только `import type`: такой цикл в файловом графе проходит. Для проверки модульного графа создай два модуля с взаимными `import type` через публичные входы. Ожидай `no-module-cycles`. Правило сообщает цикл один раз за прогон и перечисляет участников в сообщении.

**Пакетный API проверяется отдельно.** В той же песочнице создай пакет `node_modules/@demo/date/` с существующими `index.js` и `private.js`. В его `package.json` задай `{"name":"@demo/date","type":"module","exports":{".":"./index.js"}}`. Импорт `@demo/date/private` прошёл указанную конфигурацию Oxlint. Следующие команды проверяют эту же границу штатным резолвером Node. Первая завершается с кодом 0, вторая — с `ERR_PACKAGE_PATH_NOT_EXPORTED`. В клиенте проверяй также сборку с его реальным резолвером. [Контракт package exports](https://nodejs.org/api/packages.html#package-entry-points)

```sh
node --input-type=module -e "await import('@demo/date')"
node --input-type=module -e "await import('@demo/date/private')"
```

Для проверки в IDE сравни диагностику того же файла с CLI. Редактор использует локальный `oxlint --lsp`. В VS Code/Cursor официальное расширение называется `oxc.oxc-vscode`. [Подключение редакторов](https://oxc.rs/docs/guide/usage/linter/editors)

Для сравнения с универсальным навыком автора см. его [инструкции по линтерам](https://github.com/Sdju/feod/blob/54a39cd4a44fbd01620ac58a0367cc45af77c895/skills/feod/references/lint.md). Поставляемая вместе с тем навыком команда `feod.mjs info --json` показывает профиль и структуру проекта. Диагностику импортов выдаёт подключённый линтер. [Описание официального навыка](https://feod.dev/tools/agent-skill)
