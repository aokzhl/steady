# PowerSync, TanStack DB и TanStack Query на примере помодоро Steady

2 декабря 2026 года. Разбор варианта для прототипа. В принятом MVP Electron читает локальный SQLite через TanStack Query, а Focus доставляет результаты через свой HTTP-протокол с `outbox`, снимком и курсором. Подключение PowerSync вместо этой доставки потребовало бы изменения ADR-0012. Мобильный клиент на React Native относится к следующему этапу. [ADR-0011](../adr/0011-electron-react-native.md) · [ADR-0012](../adr/0012-offline-sync-by-cursor.md) · [MVP](../MVP.md#сохранение-и-синхронизация-результатов) · [Сравнение библиотек](archive/2026-12-02-steady-local-first-libraries.md)

| Инструмент | Что делает в этом сценарии |
| --- | --- |
| **PowerSync** | SDK хранит строки и очередь отправки в SQLite на устройстве. Серверный PowerSync Service читает закоммиченные изменения из PostgreSQL и доставляет разрешённые строки в SQLite устройств. Отправку записей в Focus вызывает SDK через написанную Steady функцию `upload`. [Архитектура](https://docs.powersync.com/architecture/architecture-overview) · [Очередь и загрузчик](https://docs.powersync.com/configuration/app-backend/client-side-integration) |
| **TanStack Query** | `useQuery` хранит возвращённую выборку и состояние её чтения. Функция `queryFn` может читать SQLite через IPC или обращаться к HTTP. Уведомление из Electron main вызывает `invalidateQueries`, после чего экран перечитывает SQLite. [Функция запроса](https://tanstack.com/query/latest/docs/framework/react/guides/query-functions) · [Инвалидирование](https://tanstack.com/query/latest/docs/framework/react/guides/query-invalidation) |
| **TanStack DB** | `createCollection` создаёт реактивную коллекцию строк, а `useLiveQuery` подписывает UI на выборку из коллекций. Адаптер `@tanstack/powersync-db-collection` связывает коллекцию с локальной SQLite PowerSync. Можно фильтровать и соединять несколько коллекций и применять оптимистичные изменения. [TanStack DB](https://tanstack.com/db/latest/docs/overview) · [PowerSync SQLite Collection](https://tanstack.com/db/latest/docs/collections/powersync-collection) |
| **Focus на FastAPI** | Проверяет токен и правила Steady, сохраняет результат и подтверждение UUID в PostgreSQL. [ADR-0006](../adr/0006-sso-login-and-access-tokens.md) · [ADR-0012](../adr/0012-offline-sync-by-cursor.md) |

Путь сохранённого результата в Electron с SQLite в main проходит от окна A до окна B через `React → IPC → SQLite A → upload → FastAPI Focus → PostgreSQL → PowerSync Service → SQLite B → IPC → React`. TanStack Query обслуживает окно. TanStack DB можно добавить для экрана с живыми выборками, когда у него есть подходящий источник данных. Обе библиотеки могут работать в одном приложении, например Query обслуживает HTTP-запросы аккаунта, а DB строит историю поверх локальной коллекции. [IPC Electron](https://www.electronjs.org/docs/latest/tutorial/ipc) · [Интеграции PowerSync](https://docs.powersync.com/client-sdks/frameworks/tanstack) · [Адаптер SQLite](https://tanstack.com/db/latest/docs/collections/powersync-collection)

## От запуска без сети до результата на другом устройстве

**1. Mac A начинает помодоро без сети.** Уже открытый локальный профиль доступен сразу. Состояние запущенного инструмента принадлежит текущему Mac. Ниже `active_timer` — локальная таблица, `focus_results` — синхронизируемая. При сохранении `finishPomodoro` применяет уже посчитанное фактическое рабочее время и удаляет сохранённое состояние активной сессии вместе с записью результата. Схема сокращена. В `payload_json` показано место для идентичности сессии, рабочих отрезков, причины окончания, параметров запуска и связи с делом при её наличии. UUID операции закреплён за данным сохранением. PowerSync добавляет `id` к управляемой таблице автоматически. Триггер PowerSync записывает строку и `PUT` в SQLite атомарно. [MVP](../MVP.md#сохранение-и-синхронизация-результатов) · [Схема Node SDK](https://docs.powersync.com/client-sdks/reference/node) · [Локальные таблицы](https://docs.powersync.com/client-sdks/advanced/local-only-usage) · [Триггеры очереди](https://docs.powersync.com/configuration/app-backend/client-side-integration#how-local-writes-are-detected)

```ts
import { column, PowerSyncDatabase, Schema, Table } from '@powersync/node'

const schema = new Schema({
  active_timer: new Table({ state_json: column.text }, { localOnly: true }),
  focus_results: new Table({
    owner_id: column.text,
    operation_id: column.text,
    kind: column.text,
    ended_at: column.text,
    work_ms: column.integer,
    payload_json: column.text,
  }),
})

// profileDirectory принадлежит одному аккаунту, выбранному в main.
const db = new PowerSyncDatabase({
  schema,
  database: { dbFilename: 'steady.db', dbLocation: profileDirectory },
})

type ActivePomodoro = { id: string; startedAt: string }
type FinishedPomodoro = {
  id: string
  operationId: string
  sessionId: string
  endedAt: string
  workMs: number
  details: Record<string, unknown>
}

async function startPomodoro(session: ActivePomodoro) {
  await db.execute('INSERT INTO active_timer (id, state_json) VALUES (?, ?)', [
    session.id, JSON.stringify(session),
  ])
}

// result вычисляет владелец сессии в main из локального состояния таймера.
async function finishPomodoro(result: FinishedPomodoro) {
  await db.writeTransaction(async (tx) => {
    const active = await tx.getOptional(
      'SELECT id FROM active_timer WHERE id = ?', [result.sessionId],
    )
    if (!active) return

    await tx.execute(
      `INSERT INTO focus_results
       (id, owner_id, operation_id, kind, ended_at, work_ms, payload_json)
       VALUES (?, ?, ?, 'pomodoro', ?, ?, ?)`,
      [result.id, profile.accountId, result.operationId, result.endedAt,
        result.workMs, JSON.stringify(result.details)],
    )
    await tx.execute('DELETE FROM active_timer WHERE id = ?', [result.sessionId])
  })
}
```

Проверка активной сессии внутри той же транзакции защищает от двойного завершения. Если две команды одновременно пытаются сохранить один результат, первая удаляет активную сессию, а вторая уже не создаёт строку и операцию.

**2. После SQLite-коммита окно обновляет локальную историю.** Electron main определяет таблицы выборки через `resolveTables`, подписывается через `onChangeWithCallback` и публикует событие окнам текущего профиля. Steady предоставляет `listFocusResults(scope)` и `onFocusResultsChanged(callback)` через preload, используя `ipcMain.handle` / `ipcRenderer.invoke` и `webContents.send`. Main сверяет отправителя и область входа, а подписка объединяет близкие по времени изменения. Один путь обновляет историю после локальной записи и после скачивания. [API подписки PowerSync](https://powersync-ja.github.io/powersync-js/common/interfaces/CommonPowerSyncDatabase.html#onchangewithcallback) · [IPC Electron](https://www.electronjs.org/docs/latest/tutorial/ipc)

```ts
// Electron main. При закрытии профиля вызывается stopWatching().
const historyLimit = 100
const historySql = `SELECT id, kind, ended_at, work_ms
  FROM focus_results ORDER BY ended_at DESC, id LIMIT ?`
const tables = await db.resolveTables(historySql, [historyLimit])
const stopWatching = db.onChangeWithCallback(
  { onChange: () => notifyProfileWindows(profile.scope) },
  { tables, throttleMs: 100 },
)
const listFocusResults = () => db.getAll<FocusResult>(historySql, [historyLimit])
```

```tsx
// Electron renderer. Хук вызывается внутри QueryClientProvider.
import { useEffect } from 'react'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { steady } from '@/shared/api'

export const getFocusResultsQueryOptions = (scope: string) => queryOptions({
  queryKey: ['focus-results', scope],
  queryFn: () => steady.listFocusResults(scope),
  networkMode: 'always',
})

function FocusResultsSubscription({ scope }: { scope: string }) {
  const queryClient = useQueryClient()
  useEffect(() => {
    let active = true
    const filter = { queryKey: getFocusResultsQueryOptions(scope).queryKey, exact: true }
    const unsubscribe = steady.onFocusResultsChanged(async (changedScope) => {
      if (changedScope !== scope) return
      await queryClient.cancelQueries(filter)
      if (active) await queryClient.invalidateQueries(filter)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [scope, queryClient])
  return null
}

function FocusHistory({ scope }: { scope: string }) {
  const { data, isPending, isError } = useQuery(getFocusResultsQueryOptions(scope))
  if (isPending) return <p>Читаем локальную историю…</p>
  if (isError && !data) return <p>История недоступна</p>
  if (!data?.length) return <p>В локальной истории пока ничего нет</p>
  return <ul>{data.map((row) => (
    <li key={row.id}>{row.work_ms == null ? '—' : `${row.work_ms / 60_000} мин`}</li>
  ))}</ul>
}
```

`scope` идентифицирует текущий вход, включая новый вход в тот же аккаунт. Если история открыта в нескольких компонентах одного окна, подписку на IPC может держать один владелец профиля. При параметризации отчёта диапазон и фильтры входят в ключ, а событие инвалидирует общий префикс профиля. `networkMode: 'always'` даёт чтениям SQLite работать офлайн. Для React-мутации, которая вызывает локальное сохранение через IPC, применяется тот же режим. Отмена Query в примере защищает от уже запущенного чтения старого снимка. Повторное чтение может начаться, даже если исходный IPC-вызов ещё выполняется. [Профиль FeOD](https://github.com/aokzhl/steady/blob/f6a5d82d8608d2ab4923339cc80ab9e2aab60a59/feod.profile.md) · [Режимы Query](https://tanstack.com/query/latest/docs/framework/react/guides/network-mode) · [Отмена Query](https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation) · [Проверка гонки в Steady](archive/2026-11-27-steady-tanstack-query-vs-mobx.md#что-важно-для-локальных-запросов)

**3. После подключения SDK передаёт локальные записи в FastAPI.** Локальный экран открывается до попытки сетевого подключения. В текущем Node SDK `authenticator.resolveCredentials()` возвращает JWT для PowerSync, а `upload` — функция `MutationUploader` со входом `{ database }`. `getNextCrudTransaction()` возвращает старейшую ожидающую транзакцию. В ней идентификатор строки находится в `op.id`, а значения столбцов — в `op.opData`. `PUT` обозначает тип операции в очереди SDK. Наш `focusApi.commitResults` отправляет элементы этой транзакции через HTTP `POST /focus/results/batch`. [Node SDK](https://docs.powersync.com/client-sdks/reference/node) · [Подключение PowerSync](https://docs.powersync.com/configuration/app-backend/client-side-integration) · [CrudEntry](https://powersync-ja.github.io/powersync-js/common/interfaces/CrudEntry.html)

```ts
import { UpdateType, type MutationUploader } from '@powersync/node'

const upload: MutationUploader = async ({ database }) => {
  const transaction = await database.getNextCrudTransaction()
  if (!transaction) return

  const results = transaction.crud.map((op) => {
    if (op.table !== 'focus_results' || op.op !== UpdateType.PUT) {
      throw new Error('Unsupported result operation')
    }
    return { ...op.opData, id: op.id }
  })
  const receipt = await focusApi.commitResults(profile.scope, results)
  if (receipt.rejections.length > 0) {
    await localHistory.storeRejected(profile.scope, results, receipt.rejections)
  }
  await transaction.complete()
}

// Запускается в фоне для авторизованного профиля.
await db.connect({
  powerSyncEndpoint,
  authenticator: syncAuth,
  upload,
})
```

Новая форма `connect` доступна с `@powersync/node` 1.3.0, `@powersync/react-native` 2.4.0 и `@powersync/web` 2.6.0. В старых примерах `connect(connector)` принимает `fetchCredentials()` с `{ endpoint, token }` и `uploadData(database)`. Старая форма пока поддерживается. У `syncAuth` в новой форме есть `resolveCredentials()` и, при кэшировании выданного backend токена, `invalidateCredentials()` для его обновления. [Новая форма](https://docs.powersync.com/configuration/app-backend/client-side-integration#authenticator) · [Переход с backend connector](https://docs.powersync.com/configuration/app-backend/client-side-integration#backend-connector)

**4. Focus коммитит результат и подтверждение.** Маршрут ниже иллюстративный. Сервис сверяет подпись, срок и назначение access token, получает владельца из токена, проверяет содержимое записи и атомарно сохраняет её вместе с подтверждением UUID операции. Повтор операции того же аккаунта после потери HTTP-ответа возвращает сохранённое подтверждение без второй строки. Если ответ приходит лишь после коммита, `complete()` можно вызвать после положительного подтверждения, а покрытие репликацией будет отдельным checkpoint PowerSync. [ADR-0006](../adr/0006-sso-login-and-access-tokens.md) · [ADR-0012](../adr/0012-offline-sync-by-cursor.md) · [Запись до ответа](https://docs.powersync.com/handling-writes/write-path/concepts#applying-writes-before-responding)

```python
@router.post("/focus/results/batch")
async def commit_results(
    body: ResultBatch, account: CurrentAccount, session: FocusDbSession
) -> ResultBatchReceipt:
    async with session.begin():
        receipt = await focus_results.store_idempotently(session, account.id, body.results)
    return receipt
```

`focusApi.commitResults` проверяет, что ответ содержит подтверждение или окончательный отказ для каждой операции. При временной ошибке транзакция остаётся для повтора. При окончательном отказе `localHistory.storeRejected` идемпотентно сохраняет отказанные результаты и причины в локальной таблице до `complete()`. История должна читать и эту таблицу, поскольку следующий снимок может убрать отказанную строку из синхронизируемой выборки. Для неподдерживаемой операции защитная проверка в примере останавливает отправку. В реализации такой отказ нужно обработать до `complete()`, чтобы очередь могла продолжить работу. При выходе Steady закрывает соединение и подписки, сохраняя файл и очередь исходного аккаунта. `disconnectAndClear()` стирает синхронизируемые данные. Гость использует отдельное локальное пространство, перенос сохранённых результатов происходит по согласию. [Отказы PowerSync](https://docs.powersync.com/handling-writes/write-path/concepts#what-happens-when-a-write-fails) · [API отключения](https://powersync-ja.github.io/powersync-js/common/interfaces/CommonPowerSyncDatabase.html#disconnectandclear) · [ADR-0007](../adr/0007-local-account-data-and-guest-import.md) · [MVP](../MVP.md#сохранение-и-синхронизация-результатов)

**5. На устройстве B появляется тот же сохранённый результат.** PowerSync Service читает PostgreSQL через логическую репликацию. В прототипе таблица `focus_results` должна быть в publication `powersync`. Поток с `auto_subscribe: true` отдаёт строки аккаунта, указанного в подписанном JWT (`auth.user_id()` получает его `sub`). После коммита скачанных строк SQLite устройства B уведомляет локальный экран. Первому входу на новом устройстве сеть нужна, чтобы получить историю аккаунта. Уже загруженная история доступна при следующем запуске без сети. Запущенный таймер с Mac A находится в локальной таблице и в этот поток не попадает. [Настройка PostgreSQL](https://docs.powersync.com/configuration/source-db/setup) · [Sync Streams](https://docs.powersync.com/sync/streams/quickstart) · [JWT](https://docs.powersync.com/configuration/auth/custom#jwt-requirements) · [MVP](../MVP.md#сохранение-и-синхронизация-результатов)

```yaml
config:
  edition: 3
streams:
  account_focus_results:
    auto_subscribe: true
    query: SELECT * FROM focus_results WHERE owner_id = auth.user_id()
```

## Когда SDK доступен прямо из React

**PowerSync и TanStack Query.** На React Native или в renderer с PowerSync Web SDK можно подключить `@powersync/tanstack-react-query`. Его `useQuery` учитывает изменения зависимых таблиц, когда задан `query` с SQL и при необходимости `parameters`. Внутри он использует `PowerSyncContext` и инвалидирует ключ в `QueryClientProvider`. Для экранов, которые читают уже доступный SQLite офлайн, показан явный `networkMode: 'always'`. Обычный `queryFn` у этого хука не добавляет наблюдение SQL. Когда SDK находится в Electron main, renderer получает предметные методы IPC, поэтому для предыдущего примера достаточно обычного `@tanstack/react-query`. [README интеграции](https://github.com/powersync-ja/powersync-js/tree/main/packages/tanstack-react-query) · [Реализация подписки](https://github.com/powersync-ja/powersync-js/blob/main/packages/tanstack-react-query/src/hooks/usePowerSyncQueries.ts) · [Режимы Query](https://tanstack.com/query/latest/docs/framework/react/guides/network-mode)

```tsx
import { useQuery } from '@powersync/tanstack-react-query'

const history = useQuery<FocusResult>({
  queryKey: ['focus-results', scope, 'pomodoro'],
  query: 'SELECT id, kind, ended_at, work_ms FROM focus_results WHERE kind = ?',
  parameters: ['pomodoro'],
  networkMode: 'always',
})
```

**PowerSync и TanStack DB.** `powerSyncCollectionOptions` получает объект SDK и таблицу клиентской схемы. С локальным SDK коллекция получает изменения из SQLite, а `useLiveQuery` обновляет экран без ручных вызовов `invalidateQueries`. При записи через коллекцию `.when('settled')` в этой версии ждёт локальную запись и её наблюдение коллекцией. Доставка в FastAPI всё так же проходит через `upload`. Для завершения таймера Steady общий атомарный переход результата и активной сессии можно оставить в `db.writeTransaction`: коллекция увидит изменения SQLite. Отдельный `insert` ниже служит примером API для добавления одной строки. [PowerSync SQLite Collection](https://tanstack.com/db/latest/docs/collections/powersync-collection) · [Транзакции DB](https://tanstack.com/db/latest/docs/reference/interfaces/Transaction) · [PowerSyncTransactor](https://github.com/TanStack/db/blob/main/packages/powersync-db-collection/src/PowerSyncTransactor.ts)

```tsx
import { createCollection, eq, useLiveQuery } from '@tanstack/react-db'
import { powerSyncCollectionOptions } from '@tanstack/powersync-db-collection'

// Создаётся один раз внутри текущего локального профиля React Native / Web.
const results = createCollection(powerSyncCollectionOptions({
  database: db,
  table: schema.props.focus_results,
}))

function usePomodoroHistory() {
  return useLiveQuery((q) => q.from({ result: results })
    .where(({ result }) => eq(result.kind, 'pomodoro'))
    .orderBy(({ result }) => result.ended_at, 'desc'))
}

async function insertOneResult(row: typeof schema.types.focus_results) {
  await results.preload()
  await results.insert(row).when('settled')
}
```

`@tanstack/powersync-db-collection` использует SQLite-версию SDK. `@tanstack/powersync-direct-collection` обращается к PowerSync через отдельную реализацию протокола и по умолчанию хранит коллекции в памяти. Для SQLite в Electron main коллекция в том же процессе может пользоваться SDK. В renderer React-хук получит данные через собственный IPC-адаптер или SDK, запущенный в renderer. Для предыдущего примера достаточно Query через IPC. `queryCollectionOptions` из `@tanstack/query-db-collection` позволяет использовать результат TanStack Query, например отдельную HTTP-выборку, как источник другой коллекции. У коллекции PowerSync источником уже служит SQLite. Если клиент использует оба подхода для чтения, команды записи могут идти к одной локальной базе и её долговечной очереди. [SQLite-адаптер](https://tanstack.com/db/latest/docs/collections/powersync-collection) · [Direct-адаптер](https://tanstack.com/db/latest/docs/collections/powersync-direct-collection) · [Query Collection](https://tanstack.com/db/latest/docs/collections/query-collection) · [Ограничения `contextBridge`](https://www.electronjs.org/docs/latest/api/context-bridge#api)

## Совместимость и границы проверки

- Проверенные версии npm — `@powersync/node` 1.3.1, `@powersync/react-native` 2.4.1, `@powersync/tanstack-react-query` 0.3.8, `@tanstack/react-query` 5.108.4 и оба пакета TanStack DB в примере 1.0.0-rc.1.7. PowerSync помечает Node SDK как GA, а обе свои интеграции с TanStack как Alpha. В старых примерах TanStack DB встречается `isPersisted.promise`, в текущем RC используется `when('settled')`. [Статус PowerSync](https://docs.powersync.com/resources/feature-status) · [Реестр Node SDK](https://registry.npmjs.org/@powersync%2fnode/1.3.1) · [Реестр DB](https://registry.npmjs.org/@tanstack%2freact-db/1.0.0-rc.1.7) · [Реестр DB-адаптера](https://registry.npmjs.org/@tanstack%2fpowersync-db-collection/1.0.0-rc.1.7) · [Транзакции DB](https://tanstack.com/db/latest/docs/reference/interfaces/Transaction)
- В изолированной проверке TypeScript и Node результат, добавленный через `insert().when('settled')`, появился в SQLite и живой коллекции. CRUD-запись сохранилась после закрытия и повторного открытия SQLite без `connect()`. Отдельная проверка `QueryObserver` подтвердила, что отмена и инвалидирование заменяют незавершённое старое чтение новым при работе офлайн. Сквозной сценарий с FastAPI, PostgreSQL и двумя устройствами, а также установленная сборка Electron с `better-sqlite3`, требуют отдельной проверки. [Electron main-демо](https://github.com/powersync-ja/powersync-js/tree/main/demos/example-electron-node) · [Рекомендации Node SDK](https://docs.powersync.com/client-sdks/reference/node)
- Для будущих редактируемых задач ADR-0012 требует независимого чтения изменений, отправки остальных сущностей при конфликте и сохранения обоих вариантов. В стандартном режиме PowerSync необработанная транзакция удерживает отправки за ней, а наличие записей в очереди задерживает применение нового checkpoint на этом устройстве. Для требований Steady нужна отдельная прикладная обработка и проверка этого поведения. [Конфликты Steady](../adr/0012-offline-sync-by-cursor.md#конфликты-при-редактировании) · [Порядок очереди PowerSync](https://docs.powersync.com/handling-writes/write-path/concepts#what-happens-when-a-write-fails) · [Согласованность PowerSync](https://docs.powersync.com/architecture/consistency#client-side-mutations)
