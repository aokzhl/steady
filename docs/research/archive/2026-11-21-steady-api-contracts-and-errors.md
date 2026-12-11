# Контракты sso и Focus и обработка ошибок в Steady

21 ноября 2026 г. Исследование для выбора инструментов и правил обработки ошибок.

## Что уже принято

Каждый сервис FastAPI публикует свой OpenAPI в `contracts/`. Сервисы развёртываются независимо и владеют разными БД и миграциями PostgreSQL. Публичный DTO сервиса описывает данные на проводе. ORM-модель остаётся внутри сервиса, а модель интерфейса и команда Electron могут иметь другие поля. Клиенты генерируются по мере появления платформ. CI должен проверять актуальность контрактов и результатов генерации. Выбор генератора в ADR открыт. [ADR-0002](../../adr/0002-microservices-and-product-data.md), [ADR-0004](../../adr/0004-polyglot-monorepo.md), [ADR-0005](../../adr/0005-openapi-client-contracts.md).

Пользователь подтвердил SQLAlchemy и Alembic для сервисов и выбрал TypeScript для Electron и React Native для мобильного клиента. План вывода схем ниже рассчитан на этих потребителей. Упоминание Swift в исторических ADR отражает прежнее направление. Выбор ORM и миграций сохраняет независимость публичных схем Pydantic от структуры таблиц и графа ORM. [SQLAlchemy ORM](https://docs.sqlalchemy.org/en/20/orm/), [Alembic](https://alembic.sqlalchemy.org/en/latest/), [предыдущая запись о клиентах](2026-11-20-react-monorepo.md), [исторический ADR-0010](../../adr/0010-electron-macos-swift-ios.md).

Для MVP сквозной сценарий — доставка **результата инструмента времени** в Focus. Сначала Mac сохраняет результат и намерение отправить его за владельцем. Повторная отправка использует тот же UUID. Аккаунт читает историю из Focus. Задачи и отметки выполнения сохраняются локально, гостевой импорт запускается с согласия пользователя. Пример формы ниже редактирует локальную задачу. Имена операций, статусы и DTO ниже служат предложениями для обсуждения. [MVP, «Сохранение и синхронизация результатов»](../../MVP.md#сохранение-и-синхронизация-результатов), [ADR-0006](../../adr/0006-sso-login-and-access-tokens.md), [ADR-0007](../../adr/0007-local-account-data-and-guest-import.md).

## Как получить TypeScript и работающие при исполнении Zod-схемы

Предлагаю хранить артефакты независимо, например `contracts/sso/openapi.json` и `contracts/focus/openapi.json`. Каждый сервис вызывает собственный `app.openapi()` без сетевого подключения к PostgreSQL. Прикладные зависимости подставляются при обработке запроса или старте процесса. Сортировка ключей, стабильные `operation_id` и закреплённые генератор и компилятор делают изменения обозримыми. Отдельные выходные каталоги `frontend/packages/api-client/src/generated/{sso,focus}` сохраняют собственные имена, версии и базовый URL каждого сервиса. Токен, адрес окружения и транспорт передаются при создании клиента. [FastAPI — OpenAPI](https://fastapi.tiangolo.com/how-to/extending-openapi/), [operationId](https://fastapi.tiangolo.com/advanced/path-operation-advanced-configuration/#openapi-operationid), [генерация SDK](https://fastapi.tiangolo.com/advanced/generate-clients/).

В качестве первого кандидата подходит **Hey API + Fetch + Zod 4**. Один проход по каждому контракту генерирует типы, операции и исполняемые схемы. Для проверенного примера конфигурация выглядела так. Входной путь и каталог вывода передаются для каждого сервиса. [Hey API SDK](https://heyapi.dev/docs/openapi/typescript/plugins/sdk), [Zod plugin](https://heyapi.dev/docs/openapi/typescript/plugins/zod).

```js
import { createClient } from "@hey-api/openapi-ts"

for (const service of ["sso", "focus"]) {
  await createClient({
    input: `contracts/${service}/openapi.json`,
    output: `frontend/packages/api-client/src/generated/${service}`,
    plugins: [
      "@hey-api/typescript",
      "@hey-api/client-fetch",
      "zod",
      { name: "@hey-api/sdk", validator: "zod" },
    ],
  })
}
```

Другой кандидат — **Orval**. Он поддерживает Fetch, React Query и генерацию Zod. Стоит выбирать его при необходимости уже готовых HTTP-хуков и после той же проверки ошибочных ответов. В Electron renderer часто обращается к main по IPC, поэтому HTTP-хук привязан к другому транспорту. **openapi-typescript + openapi-fetch** даёт компактный типизированный Fetch-клиент. Для нужной Steady проверки входящего JSON во время исполнения понадобится отдельный генератор валидаторов либо явная схема. [Orval](https://github.com/orval-labs/orval), [openapi-typescript](https://openapi-ts.dev/introduction), [openapi-fetch](https://openapi-ts.dev/openapi-fetch/), [исследование границы Electron](2026-11-20-react-monorepo.md).

### Что удалось воспроизвести

Во временном каталоге два приложения FastAPI 0.165.0 с Pydantic 2.14.4 экспортировали отдельные схемы. Hey API 0.99.0 с TypeScript 5.9.3 сгенерировал оба клиента и валидаторы Zod 4.6.7. При первом запуске с автоматически разрешённым TypeScript 7.0.2 генератор завершился на `ts.SyntaxKind.AnyKeyword`. При выборе инструмента следует закрепить **проверенную пару** в lock-файле. Здесь проверена конкретная сборка, совместимость остальных версий остаётся открытой. [Релиз генератора](https://registry.npmjs.org/@hey-api/openapi-ts/0.99.0).

Тестовая операция `PUT /results/{result_id}` принимала короткое тело с числом секунд. Два запроса с одним UUID и одинаковым телом дали `200` и единственную запись в памяти. Запрос с тем же UUID и другим телом дал `409`, отрицательное число секунд дало стандартный FastAPI `422`. Полученные тела проверены в TypeScript. Упрощённая операция проверяет инструментарий. Состав результата MVP включает также владельца, инструмент, принадлежность сессии и фактические отрезки. Конкурентная запись в PostgreSQL и защита между аккаунтами требуют отдельных интеграционных тестов. [MVP](../../MVP.md), [FastAPI — дополнительные ответы](https://fastapi.tiangolo.com/advanced/additional-responses/).

| Что подали сгенерированному Fetch-клиенту | Наблюдение и следствие для адаптера |
|---|---|
| `200 application/json` с правильным UUID, затем JSON с пропущенным обязательным полем | Валидный ответ прошёл, во втором случае SDK вернул ошибку проверки при `throwOnError: false`. |
| `409 application/json` с известным кодом, неизвестным кодом и `{}` | Все три тела вернулись в `error`. Вызов сгенерированного `zConflict.safeParse(error)` принял только известный обязательный код. |
| `200 text/html` и неожиданный `204` у операции, обещающей JSON-квитанцию | Транспорт вернул данные без ошибки. Перед признанием доставки адаптер проверяет разрешённый **статус, media type и квитанцию**, включая совпадение UUID. Для операции с объявленным `204` адаптер отдельно обрабатывает пустой ответ. |
| `503 text/html`, отклонённый `fetch` | В первом случае сохранился HTTP-статус. Во втором `response` отсутствовал. Наличие поля `error` само по себе ничего не говорит о причине. |

Выполнена проверка на сохранённых реальных ответах FastAPI и подменённом Fetch. В проверенной версии сгенерированный транспорт вызывает валидатор на ветке успешного JSON. При `throwOnError: false` он может вернуть в `error` тело HTTP-ответа, ошибку валидации запроса или ответа, исключение Fetch. Ошибка проверки **исходящего** запроса означает, что отправка ещё не началась. Полученный ответ с повреждённой квитанцией уже оставляет исход записи неопределённым. Эти случаи различают по этапу операции. Одного TS-типа ошибки от генератора недостаточно. [Код Fetch-клиента проверенной версии](https://cdn.jsdelivr.net/npm/@hey-api/openapi-ts@0.99.0/dist/clients/fetch/client.ts), [Zod parse и safeParse](https://zod.dev/basics).

Для принятия квитанции примера проверка помещается в адаптер Focus. Он передаёт сюда ответ и данные SDK после обработки транспортного сбоя и HTTP-отказов. При ином UUID запись остаётся в очереди. Этот фрагмент проверен также на HTML, неожиданном пустом ответе и квитанции другой операции. [Zod, safeParse](https://zod.dev/basics), [MVP](../../MVP.md).

```ts
import { zReceipt } from "./generated/focus/zod.gen"

class ContractFault extends Error {}

function readReceipt(response: Response, candidate: unknown, sentId: string) {
  const media = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()
  if (response.status !== 200 || media !== "application/json") {
    throw new ContractFault("Unexpected receipt response")
  }
  const parsed = zReceipt.safeParse(candidate)
  if (!parsed.success || parsed.data.result_id !== sentId) {
    throw new ContractFault("Invalid receipt for this operation")
  }
  return parsed.data
}
```

## Что записать в HTTP-контракт

Для операции доставки предлагается `PUT /results/{result_id}` и квитанция с UUID. Сервер берёт владельца из проверенного токена. Уникальность пары «владелец, UUID» и запись проверяются в транзакции. Повтор того же содержания возвращает подтверждение с тем же UUID. Та же пара с иным неизменяемым содержанием возвращает документированный конфликт, который сохраняется для разбора. Сравнивать следует согласованные семантические поля после валидации. Порядок ключей JSON не характеризует результат. При ответе `201` на первое создание и `200` при повторе клиент и OpenAPI должны явно поддерживать оба статуса. [MVP](../../MVP.md), [RFC 9110, идемпотентные методы](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2), [PostgreSQL, составные ограничения уникальности](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-UNIQUE-CONSTRAINTS).

На стороне сервиса `response_model` описывает успешный ответ. Для каждого предусмотренного отказа `responses={409: {"model": Conflict, ...}}` публикует его схему. Обработчик сам возвращает правильные status, media type и DTO, например `JSONResponse(status_code=409, content=problem.model_dump(mode="json"))`. Для различения причин достаточно обязательного поля `code: Literal["result_payload_conflict"]` без default. Модель с пропускаемым дискриминатором способна принять `{}` как известную ошибку. `raise HTTPException(detail=...)` даёт стандартную обёртку `detail`, а автоматический `422` имеет собственную форму. Если выбрать общий профиль RFC 9457, потребуется согласовать `application/problem+json`, тип проблемы и расширения, отразить их в OpenAPI и вернуть этот же формат из обработчиков, включая ошибки валидации. Клиент отображает локальный текст по коду. SQL, stack trace, токены и введённые секреты исключаются из публичного ответа и диагностических событий. [FastAPI — описание ответов](https://fastapi.tiangolo.com/advanced/additional-responses/), [обработка ошибок валидации](https://fastapi.tiangolo.com/tutorial/handling-errors/), [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html).

## Result, исключение и отмена

В Go обычный `error` — возвращаемое значение, а `panic` прерывает обычное исполнение. Библиотеки JavaScript часто используют отклонённый Promise и для вполне ожидаемого отказа транспорта. Поэтому один факт `throw` ничего не говорит об аварийности. Для команд Steady предлагаю маленький локальный тип. `E` перечисляет известные варианты **этой** операции, для которых у вызывающего есть содержательное действие. В Python тот же принцип можно выразить объединением нескольких типизированных результатов бизнес-команды. HTTP-адаптер выбирает статус. Исключения драйвера и ошибки программирования идут в обработчик инфраструктуры. Только конкретное известное ограничение БД после rollback можно перевести в соответствующий отказ. [Go, обработка ошибок](https://go.dev/blog/error-handling-and-go), [Effective Go, panic](https://go.dev/doc/effective_go#panic), [TypeScript, discriminated unions](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#discriminated-unions), [FastAPI, обработчики исключений](https://fastapi.tiangolo.com/tutorial/handling-errors/).

```ts
type Result<T, E> =
  | { ok: true; value: T }
  | { ok: false; error: E }

type RenameError = { code: "title_required" } | { code: "task_missing" }
type Rename = (input: { title: string }) => Promise<Result<void, RenameError>>
```

Успех и ожидаемый отказ становятся взаимоисключающими. В `switch` компилятор с `never` показывает пропущенный вариант при расширении типа. Пара необязательных полей допускает и одновременные `data` и `error`, и отсутствие обоих. Такой Result сохраняет семантику Promise. TypeScript позволяет вызывающему проигнорировать целиком возвращаемое значение. [TypeScript, exhaustiveness checking](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#exhaustiveness-checking).

### Нужна ли библиотека для Result

| Вариант | Что получит команда Steady | Цена для нашего случая |
|---|---|---|
| Локальный `Result<T, E>` на стандартном объединении TypeScript | Прозрачный `if (result.ok)`, маленькие перечисления кодов для каждой команды, обычный `async/await`. Простые объекты можно валидировать и передавать через IPC. | Исход проверяется в месте вызова. Цепочки нескольких зависимых операций пишутся явными шагами. [TypeScript, narrowing](https://www.typescriptlang.org/docs/handbook/2/narrowing.html), [сериализация Electron](https://www.electronjs.org/docs/latest/api/ipc-renderer#ipcrendererinvokechannel-args). |
| `neverthrow` | Готовые `ok/err`, `isErr()`, `match`, `andThen`, `mapErr`, асинхронный `ResultAsync`. Подходит, когда несколько шагов с разными отказами регулярно приходится соединять. Есть отдельный ESLint-плагин для правил обработки. | Дополнительный тип результата и API для изучения. Экземпляры с методами следует преобразовывать в простые DTO перед IPC. Адаптация отклонений Promise и React Query остаётся в нашем коде. [neverthrow](https://github.com/supermacro/neverthrow), [реализация ResultAsync](https://github.com/supermacro/neverthrow/blob/master/src/result-async.ts). |
| `@badrap/result` | Небольшой API с `Result.ok/err`, `map` и `chain`. Исключение в пользовательском callback передаётся вызывающему. | Тип ошибки ограничен `E extends Error`. Для кодов Steady в виде `{ code: "task_missing" }` пришлось бы вводить классы либо преобразования. [@badrap/result, API и цели](https://github.com/badrap/result). |

**Рекомендация для Steady — начать с локального объединения.** Давать `Result` командам с несколькими штатными исходами. Функции без таких развилок сохраняют `T` или `Promise<T>`. На границе SDK используется его собственная модель ответа, у формы — RHF, у чтения — контракт Query. При повторяющихся длинных цепочках можно точечно принять `neverthrow` в одном модуле, не меняя типы HTTP/IPC. Для этих решений не требуется Effect или собственная среда исполнения. Effect имеет более широкий контракт с каналом ошибки, зависимостями и запуском вычисления. [neverthrow](https://github.com/supermacro/neverthrow), [Effect type](https://effect.website/docs/getting-started/the-effect-type/).

В пробе с `neverthrow` 8.2.0 выражение `await errAsync(problem)` дало значение `Err`, а Query и мутация получили состояние успеха. `ResultAsync.fromPromise(p, mapRejected)` превращал отклонение переданного Promise в `Err`, однако исключение внутри `.map(...)` отклонило результирующий Promise. Оборачивать произвольный `catch` как `task_missing` означает, что ошибка драйвера станет ложным сообщением об удалении задачи. Код должен узнавать конкретный документированный отказ. Исключение неизвестного происхождения поднимается к границе диагностики. [Реализация ResultAsync](https://github.com/supermacro/neverthrow/blob/master/src/result-async.ts), [TanStack, query functions](https://tanstack.com/query/latest/docs/framework/react/guides/query-functions).

Если конкретный модуль использует `neverthrow` и отдаёт `ResultAsync<string, { code: "task_missing" }>`, переход к библиотеке чтения занимает несколько строк. Для экрана, где отсутствие задачи — состояние ошибки, адаптер отклоняет Promise. Для экрана, где отсутствие является нормой, допустим осознанный `return null`. Для формы сохраняется обработка обоих вариантов, показанная ниже. Поведение адаптера проверено вызовом `QueryClient.fetchQuery`. [neverthrow](https://github.com/supermacro/neverthrow), [TanStack Query](https://tanstack.com/query/latest/docs/framework/react/guides/query-functions).

```ts
class TaskMissing extends Error {}

const queryFn = async () => {
  const outcome = await readTaskTitle()
  if (outcome.isErr()) throw new TaskMissing()
  return outcome.value
}
```

### Как действовать при разных сбоях

| Сигнал на границе | Как отвечает приложение |
|---|---|
| Документированный `409` с ожидаемым кодом или известная ошибка полей `422` | Декодировать по **статусу и схеме конкретной операции**. Команда возвращает типизированный отказ. Форма связывает известное поле с локализованной подсказкой. Очередь помечает неисправимый результат для разбора и сохраняет его локально. |
| `401` при запросе с access token | Для истёкшего или недействительного токена координатор сессии может один раз обновить его через sso с объединением параллельных обновлений. При повторном отказе требуется вход в тот же аккаунт. Недоступный sso оставляет доставку ожидающей. Успех обновления допускает повтор только с безопасной семантикой операции. |
| `403` вследствие отсутствия права | Показать отказ доступа. Автоматическое обновление токена по одному статусу не исправляет право. Причины незакончившегося входа в sso обрабатывает контракт самой операции входа. |
| Обрыв соединения после отправки, timeout, `502/503/504`, ограничение `429` | Для чтения допустим ограниченный повтор с задержкой. При записи процесс мог завершиться на сервере. Outbox сохраняет владельца, UUID и неизменённое содержимое, учитывает `Retry-After` при наличии и повторяет идемпотентную доставку. Команде без защиты от повторов сначала нужна сверка исхода. |
| Некорректный JSON в успешном ответе, неизвестный код, несогласованный media type или статус | Ошибка контракта. Показать общий текст, записать операцию, статус, версию и безопасный идентификатор корреляции. Для доставки сохранить результат и остановить цикл слепых повторов до сверки или обновления клиента. Один `5xx` с HTML от прокси уже классифицируется по HTTP-статусу. |
| Отмена запроса чтения | Передать `AbortSignal` транспорту и сохранить семантику отмены для Query. При уходе с экрана не показывать сбой и не сообщать об «офлайне». Прерванное ожидание записи ничего не доказывает о состоянии на сервере. |
| Нарушен внутренний инвариант, неожиданный дефект | Поднять исключение с технической причиной, безопасно залогировать один раз на границе и завершить текущую операцию. Отдельный тип инфраструктурного сбоя допускает восстановление, например после возврата сети. Ожидаемый отказ бизнес-правила остаётся различим. |

Решения по токенам опираются на самостоятельную проверку JWT сервисом Focus и сохранение очереди за исходным аккаунтом. При смене A → B отменяются чтения A, при завершении старой операции её ответ записывается только в область A. Сроки токенов, выдача ключей и ротация refresh token требуют согласования. HTTP Fetch возвращает обычный Response даже при `4xx/5xx`. Поэтому обработчик сети, маршрутизатор статусов и декодер полезной нагрузки имеют разные обязанности. [ADR-0006](../../adr/0006-sso-login-and-access-tokens.md), [ADR-0007](../../adr/0007-local-account-data-and-guest-import.md), [RFC 6750, invalid_token и insufficient_scope](https://www.rfc-editor.org/rfc/rfc6750.html#section-3.1), [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html), [RFC 6585, 429](https://www.rfc-editor.org/rfc/rfc6585#section-4), [Fetch](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch).

## Как это выглядит в React Query, форме и Electron

**Чтение истории.** `queryFn` возвращает декодированные данные либо отклоняет Promise. Такой запрос получает штатные состояния Query, сохранение данных при неудачном фоновом обновлении и возможность повторить временный сбой. Пустая история — успешный `[]`. Отсутствие отдельной выбранной сущности может быть `null`, если интерфейс явно определил это штатным состоянием. Отказ в доступе нельзя трактовать как пустую историю. Ключ включает владельца. Для сетевого чтения адаптер передаёт сигнал дальше, политика повторов учитывает вид ошибки. Локальные запросы по IPC и локальные команды могут использовать `networkMode: "always"`. [Query functions](https://tanstack.com/query/latest/docs/framework/react/guides/query-functions), [cancellation](https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation), [retry](https://tanstack.com/query/latest/docs/framework/react/guides/query-retries), [network mode](https://tanstack.com/query/latest/docs/framework/react/guides/network-mode).

```ts
import { queryOptions, useQuery } from "@tanstack/react-query"

function historyOptions(accountId: string) {
  return queryOptions({
    queryKey: ["accounts", accountId, "history"],
    queryFn: ({ signal }) => readHistory(accountId, { signal }),
    retry: (attempt, error) => attempt < 2 && error instanceof TemporaryReadFailure,
  })
}

// Компонент использует фабрику, которую предоставляет модуль.
useQuery(historyOptions(accountId))
```

Здесь `TemporaryReadFailure` — локальная ошибка, которую адаптер создаёт только для определённых временных сбоев чтения. В Electron через IPC для отмены удалённой работы понадобится отдельная команда или идентификатор запроса. Фильтрация устаревшего ответа защищает состояние UI даже при уже завершившейся операции main. [TanStack Query, отмена](https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation), [Electron IPC и сериализация](https://www.electronjs.org/docs/latest/api/ipc-renderer#ipcrendererinvokechannel-args).

**Команда формы.** Разрешённый Promise с `{ ok: false }` попадает в `onSuccess`, устанавливает `isSuccess` и обходит `onError`. Это воспроизвелось и для `queryFn`, и для `mutationFn` на `@tanstack/query-core` 5.108.2. Предлагаю обрабатывать исход команды сразу после `mutateAsync`. Тогда только ветка `ok` инвалидирует список, сбрасывает или закрывает форму. Инфраструктурный reject перехватывается в async-обработчике формы. Для проекта, где мутации должны централизованно отражать каждый отказ через `isError/onError`, допустим другой последовательный адаптер — переводить `Err` в типизированный `CommandRejected` внутри `mutationFn` и отдельно разбирать его в обработчике. Доменные функции при этом сохраняют исходный Result. [TanStack, мутации](https://tanstack.com/query/latest/docs/framework/react/guides/mutations), [React Hook Form, handleSubmit](https://react-hook-form.com/docs/useform/handlesubmit).

Фрагмент обработчика локального редактирования. `form` получен от `useForm` с `zodResolver` для полей формы. `rename` привязан к выбранной задаче. `report` принимает `unknown` и передаёт безопасную диагностику, `afterSave` обновляет представление подтверждённой записи. Сообщение при сбое оставляет введённое название для следующего действия. [React Hook Form, setError](https://react-hook-form.com/docs/useform/seterror), [Zod resolver](https://github.com/react-hook-form/resolvers), [спецификация редактирования](../../specs/2026-11-14-issue-3-task-editing.md).

```ts
const mutation = useMutation({ mutationFn: rename, retry: false, networkMode: "always" })

const submit = form.handleSubmit(async input => {
  let result: Awaited<ReturnType<Rename>>
  try {
    result = await mutation.mutateAsync(input)
  } catch (cause) {
    report(cause)
    form.setError("root.storage", { message: "Не удалось подтвердить сохранение" })
    return
  }

  if (result.ok) {
    afterSave()
    return
  }
  switch (result.error.code) {
    case "title_required":
      form.setError("title", { message: "Введите название" })
      return
    case "task_missing":
      form.setError("root.task", { message: "Задача больше недоступна" })
      return
    default:
      return result.error satisfies never
  }
})
```

Для сетевой формы сопоставление серверных путей полям задаётся явно. Неизвестное поле даёт ошибку формы целиком. Входной DTO, модель редактирования и ответ сервиса могут расходиться, например поле подтверждения пароля существует только при вводе. Zod формы дополняет контракт условиями интерфейса. Проверки на сервере и в main сохраняются. Ошибка в async-обработчике события требует явного перехвата. Для ошибок рендера или поднимаемых во время рендера ошибок Query можно использовать React Error Boundary. [React Hook Form, setError](https://react-hook-form.com/docs/useform/seterror), [React, Error Boundary](https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary).

**Electron IPC.** Main проверяет отправителя, входные поля и актуального владельца. Preload публикует узкий метод `renameTask`. Ожидаемый отказ пересекает IPC как объект `{ ok: false, error: { code: "task_missing" } }`, объявленный в отдельной схеме IPC. При исключении в `ipcMain.handle` у renderer нет надёжного исходного класса, стека и дополнительных полей Error. Если нужна типизированная инфраструктурная ошибка, main пишет причину в журнал и возвращает отдельный DTO сбоя с безопасным кодом и идентификатором обращения. Адаптер renderer декодирует его и отклоняет Promise с локальным Error. Отдельно обрабатывается reject самого `invoke`. В этом варианте диагностике достаточно одного события с идентификатором. [Electron IPC](https://www.electronjs.org/docs/latest/tutorial/ipc), [ipcMain.handle](https://www.electronjs.org/docs/latest/api/ipc-main#ipcmainhandlechannel-listener), [проверка отправителя](https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages).

## Как проверить до выбора генератора и при изменениях API

1. В CI экспортировать оба OpenAPI без production-секретов, перегенерировать по закреплённым версиям, обнаруживать изменённые, новые и пропавшие файлы. Проверить breaking diff относительно последнего **выпущенного** контракта каждого сервиса. Проверка актуальности сама по себе не выявляет поломку установленного клиента. [ADR-0005](../../adr/0005-openapi-client-contracts.md), [oasdiff](https://github.com/oasdiff/oasdiff).
2. Сопоставить реальный ответ сгенерированной схеме для каждого значимого статуса, включая отрицательные примеры. Включить отсутствующее и `null`, новые поля, неизвестный enum, UUID, даты со смещениями, большие числа при наличии в контракте, пустой ответ, HTML от прокси. Проверить старый клиент на новых ответах и новый клиент на поддерживаемой версии сервиса. Неизвестные поля успеха иногда безопасно пропустить, новая обязательная ветка поведения требует явной обработки. [OpenAPI 3.1, Response Object](https://spec.openapis.org/oas/v3.1.1.html#response-object), [FastAPI, отдельные схемы входа и выхода](https://fastapi.tiangolo.com/how-to/separate-openapi-schemas/), [Hey API Zod](https://heyapi.dev/docs/openapi/typescript/plugins/zod).
3. Для PostgreSQL и клиента отдельно проверить одновременную доставку одного UUID, потерю ответа **после commit**, перезапуск во время отправки, повтор с отличающимся содержанием, истечение токена и переключение A → B во время запроса A. Два отправителя должны получить согласованный исход, в истории остаётся одна запись исходного владельца. [MVP](../../MVP.md), [ADR-0007](../../adr/0007-local-account-data-and-guest-import.md).
4. Для UI проверить, что ожидаемый отказ подсвечивает поле и сохраняет ввод, исключение даёт общий текст, `Err` не закрывает форму, отмена чтения сохраняет предыдущие данные. В локальной пробе Query восстановил предыдущее значение после `cancelQueries` с потреблённым сигналом. Фрагмент формы проверен строгим TypeScript с React Query и React Hook Form. Полный Electron, экран формы, production-сервисы и PostgreSQL в эту пробу не входили. [TanStack, отмена](https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation), [React Hook Form, setError](https://react-hook-form.com/docs/useform/seterror).
