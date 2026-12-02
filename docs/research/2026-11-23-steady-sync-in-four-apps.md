# Синхронизация в Orca, bb, Telegram Web A и Bluesky

Исследование исходников и предложение для Steady. Проверены текущие на момент исследования ревизии [Orca `beac2a3`](https://github.com/stablyai/orca/commit/beac2a35b576b0ec429e73bc741aa740bac013f8), [bb `796cdcc`](https://github.com/get-bb/bb/commit/796cdcc0f4bf8a55e23664035c54e8db6fe9d272), [Telegram Web A `4566a14`](https://github.com/Ajaxy/telegram-tt/commit/4566a14adb6287867f21ed6c51449292581c8653) и [Bluesky `8e989fe`](https://github.com/bluesky-social/social-app/commit/8e989feabcabeebea2e84b8447200d15599b3ea0). Метод — чтение кода, тестов и спецификаций протоколов. Наблюдаемое в исходниках поведение здесь не подтверждалось запуском приложений. В выдержках `// …` обозначает пропущенные строки.

Выдержки сопровождаются ссылками на проверенные ревизии. В рабочей копии с локальной подборкой полные цепочки вызовов можно открыть в `.worktrees/steady-sync-sources/index.html`.

2 декабря 2026. Steady принял начальный снимок и журнал с курсором аккаунта. Схема ниже сохраняет ход сравнения. [Действующее решение Steady](../adr/0012-offline-sync-by-cursor.md)

## Вывод

Для Steady предлагается сохранять результат и задание на отправку в SQLite, идемпотентно принимать результат в Focus и получать уже принятые результаты по курсору аккаунта. В Orca есть отложенная отправка и отдельный протокол дочитывания. Telegram восполняет пропуски явным запросом. bb и Bluesky показывают, как разделить подтверждение записи и обновление экранов.

Утверждённый MVP предусматривает обмен сохранёнными результатами инструментов времени. Задачи, заметки, настройки и активная сессия работают локально. Гостевой перенос после согласия имеет отдельный жизненный цикл. Технические решения о контракте, позициях и способе восстановления ниже предлагаются на обсуждение. [MVP](../MVP.md#сохранение-и-синхронизация-результатов) · [Принадлежность данных и гостевой перенос](../adr/0007-local-account-data-and-guest-import.md) · [Исследование вариантов архитектуры](archive/2026-11-23-steady-local-server-sync.md)

## Orca

**Откуда берётся состояние.** Обычные мобильные команды идут на выбранный runtime. Кэш чтений разделён по хостам и перечитывается после подключения. Мобильный чат отдельно хранит снимок переписки и черновики. В сценарии оркестрации один runtime передаёт другому журнал конкретной операции. Получатель читает удалённый поток от своего `afterSequence`. Проверки и контрольные точки учитывают отпечаток узла, ревизию привязки окружения и эпоху runtime. [Хранилище кэша](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/mobile/src/query/host-query-persistence.ts#L15-L77) · [Переподключение](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/mobile/src/query/host-connection-invalidation.ts#L11-L39) · [Чтение журнала](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/src/main/runtime/orchestration/legacy-remote-home/federation-sync.ts#L66-L146) · [Контрольная точка](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/src/main/runtime/orchestration/legacy-remote-home/federation-ack-checkpoints.ts#L1-L74)

Опубликованный Cloud Relay соединяет WebSocket мобильного клиента и хоста. Документация отдельно отмечает закрытые hosted-компоненты. Проверенный механизм обмена журналом относится к runtime Orca. [Cloud Relay](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/cloud/README.md#L1-L7)

**Как записывается и дочитывается журнал.** Сторона отправки проверяет устойчивый `messageId` в рамках операции и направления, выделяет следующую позицию и добавляет запись в SQLite-транзакции. Получатель запрашивает ограниченное число страниц, проверяет последовательность и записывает каждое событие вместе с новой позицией импорта под `BEGIN IMMEDIATE`. Удалённый runtime получает подтверждение после импорта. История Focus в MVP доступна для повторного чтения, поэтому позицию чтения достаточно хранить на клиенте. Для Steady целую страницу можно записывать одной транзакцией. [Дедупликация перед записью](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/src/main/runtime/orchestration/legacy-remote/federation-relay-enqueue.ts#L28-L53) · [Выделение позиции и запись](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/src/main/runtime/orchestration/legacy-remote/federation-relay-enqueue.ts#L153-L185) · [Транзакция импорта](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/src/main/runtime/orchestration/legacy-remote-home/federation-relay-import.ts#L44-L79) · [Коммит или откат](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/src/main/runtime/orchestration/legacy-remote-home/federation-relay-import.ts#L121-L128) · [Подтверждение импорта](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/src/main/runtime/orchestration/legacy-remote-home/federation-sync.ts#L179-L226)

[Транзакция импорта сообщения и позиции](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/src/main/runtime/orchestration/legacy-remote-home/federation-relay-import.ts#L44-L124)

```ts
this.db.exec('BEGIN IMMEDIATE')
try {
  // …
    message = this.insertMessage({ ...params.message, senderDispatchId: params.dispatchId })
  // …
  if (!duplicate) {
    this.setFederatedHomeImportSequence(params.dispatchId, params.sequence)
  }
  this.db.exec('COMMIT')
```

**Как отправляет мобильный чат.** Офлайн-отправки сохраняются вместе с черновиком и после восстановления возвращаются в очередь на паузе. При таком восстановлении записи получают новые локальные идентификаторы. Процесс отправки проверяет текущий контекст при завершении сетевого запроса. Тест воспроизводит ситуацию, когда после восстановления связи первая операция падает и следующие ждут возобновления. [Восстановление локальной очереди](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/mobile/src/session/native-chat/composer/delivery/mobile-native-chat-offline-sends.ts#L100-L161) · [Доставка](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/mobile/src/session/native-chat/composer/delivery/use-mobile-native-chat-offline-sends.ts#L59-L132) · [Тесты очереди](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/mobile/src/session/native-chat/composer/delivery/use-mobile-native-chat-offline-sends.test.ts)

[Назначение ID и паузы при восстановлении очереди](https://github.com/stablyai/orca/blob/beac2a35b576b0ec429e73bc741aa740bac013f8/mobile/src/session/native-chat/composer/delivery/mobile-native-chat-offline-sends.ts#L158-L160)

```ts
id: createUuidV4(),
seq: nextSeq++,
paused: 'closed'
```

**Что переносим.** Проверяем контекст до применения результата запроса, подтверждаем импорт после успешной записи и ограничиваем фоновую работу страницами. Для Steady UUID результата должен сохраняться при перезапуске и на каждом повторе. Порядок чата обусловлен зависимостью сообщений. Независимые результаты фокуса могут продолжать отправляться, если один получил окончательный отказ.

## bb

**Где SQLite.** bb запускает авторитетный сервер локально либо удалённо. Именно сервер владеет SQLite с рабочими данными. Приложения читают данные и отправляют команды по HTTP, а обновления получают по WebSocket. Отдельная PostgreSQL сервиса Connect содержит данные аккаунтов и сессий, поэтому наличие обеих СУБД в репозитории объясняется разделением ответственности. [Обзор системы](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/docs/system-overview.md#L3-L24) · [Схема Connect](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/packages/connect-db/src/schema.ts#L15-L47)

**Запись и повторное чтение.** В опубликованном контракте `query-tags` исход мутации определяется серверным ответом. Оптимистический слой накладывается на подтверждённый кэш, а обновление чтений происходит отдельно. Если повторное чтение падает, последнее значение остаётся доступным вместе с ошибкой чтения. В мобильном клиенте событие обновления инвалидирует связанные запросы. После переподключения обновляются данные, сохранённые до разрыва. [Контракт кэша и мутаций](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/packages/query-tags/README.md#L13-L45) · [Инвалидация при переподключении](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/apps/mobile/src/lib/query/realtime-invalidation.ts#L9-L43)

[Обновление чтений, данные которых старше момента разрыва](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/apps/mobile/src/lib/query/realtime-invalidation.ts#L13-L42)

```ts
void queryClient.invalidateQueries(
  { predicate: (query) => query.state.dataUpdatedAt < disconnectedAt },
  { cancelRefetch: false },
);
// …
if (!event.reconnected) return;
invalidateQueriesStaleSince(queryClient, event.disconnectedAt);
```

**Устойчивость на разных сторонах.** Внутренний HTTP-приём событий от host daemon сохраняет их в SQLite-транзакции, затем уведомляет подписчиков. Историю треда можно читать отдельным HTTP-запросом с границами `afterSeq`, `beforeSeq` и лимитом. Проверенный буфер отправки из daemon остаётся в памяти процесса и очищается при завершении. Перенос сервера использует SQLite Online Backup и архив состояния как разовый перенос. Для Steady применимы коммит до уведомления, постраничное чтение и приёмы согласованного снимка при переносе старой базы. Долговечную очередь на устройстве Steady обеспечивает собственная транзакция. [Серверный приём событий](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/apps/server/src/internal/events.ts#L882-L917) · [Постраничный HTTP](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/apps/server/src/routes/threads/data.ts#L366-L380) · [Буфер daemon](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/apps/host-daemon/src/event-sink.ts#L116-L130) · [Завершение буфера](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/apps/host-daemon/src/event-sink.ts#L388-L419) · [Экспорт снимка сервера](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/apps/server/src/services/server-move/export.ts#L56-L103)

[Серверная транзакция и уведомление после неё](https://github.com/get-bb/bb/blob/796cdcc0f4bf8a55e23664035c54e8db6fe9d272/apps/server/src/internal/events.ts#L884-L917)

```ts
appendResult = deps.db.transaction(
  (tx) => appendDaemonEventsInTransaction(tx, eventInputs),
  { behavior: "immediate" },
);
// …
notifyInsertedEventThreads(deps, {
  eventInputs,
  insertedInputIndexes: appendResult.insertedInputIndexes,
});
```

**Что переносим.** В Steady сохранение на устройстве, подтверждение сервера и обновление отчёта должны иметь отдельные исходы. Сбой обновления отчёта должен предлагать перечитать его. Сбой доставки должен предлагать повторить отправку с тем же UUID. Кэш чтений можно сбросить или обновить, а история и очередь хранятся в SQLite. Push-сигнал об изменении применим, если позже понадобится быстрое обновление на другом устройстве.

## Telegram Web A

**Что на диске, а что в памяти.** Клиент загружает кэш до инициализации основного состояния. Для слота аккаунта используется IndexedDB, туда попадает ограниченная выборка недавних или отображаемых сообщений. Кэш записывается с задержкой и при событиях окна. Позиции общих и канальных обновлений принадлежат отдельному объекту `localDb` в памяти worker и синхронизируются между вкладками через `BroadcastChannel`. При холодном старте worker сначала получает свежий `GetState`, а интерфейс отдельно загружает серверные списки. [Запуск](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/util/init.ts#L38-L83) · [Запись кэша](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/global/cache.ts#L178-L216) · [Ограничение истории](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/global/cache.ts#L892-L956) · [Worker localDb](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/api/gramjs/localDb.ts#L43-L80) · [Стартовый GetState](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/api/gramjs/updates/updateManager.ts#L65-L103)

**Как устраняет пропуски.** Клиент проверяет `seq` и `pts` входящих обновлений, буферизует пришедшие раньше очереди события и восстанавливает пропуск через `GetDifference` или `GetChannelDifference`. Частичный ответ имеет промежуточное состояние для следующего запроса. Для слишком большого разрыва предусмотрено получение актуальных серверных данных. Документация Telegram описывает протокол, а исходники показывают, как его применяет именно Web A. Внутреннее серверное хранение Telegram в этом репозитории не опубликовано. [Проверка позиций](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/api/gramjs/updates/updateManager.ts#L202-L265) · [Частичные ответы и TooLong](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/api/gramjs/updates/updateManager.ts#L397-L530) · [Протокол обновлений Telegram](https://core.telegram.org/api/updates)

[Запрос пропущенных обновлений и восстановление при слишком большом разрыве](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/api/gramjs/updates/updateManager.ts#L412-L421)

```ts
const response = await invoke(new GramJs.updates.GetDifference({
  pts: localDb.commonBoxState.pts,
  date: localDb.commonBoxState.date,
  qts: localDb.commonBoxState.qts,
}));

if (!response || response instanceof GramJs.updates.DifferenceTooLong) {
  forceSync();
  return;
}
```

**Как отправляет.** Для сообщения создаётся локальная оптимистическая запись и `randomId`. Протокол использует этот идентификатор для дедупликации. При подтверждении временная запись связывается с серверным ID. Транспорт может переотправить тот же запрос после переподключения, пока состояние запроса находится в памяти. Проверенный путь обычной отправки не подтверждает долговечную очередь с восстановлением после закрытия вкладки. [Оптимистическое сообщение](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/api/gramjs/methods/messages.ts#L418-L464) · [Обработка подтверждения](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/api/gramjs/methods/messages.ts#L3183-L3209) · [Повтор запроса](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/lib/gramjs/network/MTProtoSender.ts#L1981-L1998) · [Контракт random_id](https://core.telegram.org/method/messages.sendMessage)

[Генерация randomId и включение в серверный запрос](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/api/gramjs/methods/messages.ts#L464-L619)

```ts
const randomId = generateRandomBigInt();
// …
const args: SharedArgs = {
// …
peer: buildInputPeer(chat.id, chat.accessHash),
randomId,
// …
};
```

**Что переносим.** Читаем от последней применённой позиции независимо от времени сессии. При недействительном курсоре достраиваем серверную историю с нуля или из согласованного снимка и объединяем её с локальной по UUID. Подставлять текущую серверную позицию поверх ещё не полученной истории нельзя. У MVP одна последовательность результатов на аккаунт, поэтому канальные счётчики и буферизация push-пакетов не нужны для первого среза.

## Bluesky

**Что хранит приложение.** React Query создаёт отдельный клиент и дисковый кэш для каждого DID и отдельный вариант гостя. Сохраняются успешные запросы из разрешённого списка, а мутации явно исключены из сохранения. Недавний снимок Following на мобильном ограничен и подготавливается для холодного старта. При обновлении лента заполняет обнаруженные промежутки по курсору и сверяет, не заменились ли страницы пока шёл запрос. Уже доступные страницы продолжают отображаться при ошибке. [Изоляция и политика дискового кэша](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/lib/react-query.tsx#L122-L201) · [Размер снимка](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/features/followingV2/home/queries/followingSnapshot.ts#L69-L130) · [Догрузка промежутка](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/features/followingV2/home/queries/postFeed.ts#L1007-L1054)

[Политика сохранения мутаций и разделение кэша по аккаунтам](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/lib/react-query.tsx#L145-L192)

```ts
shouldDehydrateMutation: (_: any) => false,
// …
const storage = createPersistedQueryStorage(currentDid ?? 'logged-out')
const asyncPersister = createAsyncStoragePersister({
  storage,
  key: 'queryClient-' + (currentDid ?? 'logged-out'),
```

**Ближайший предметный пример — облачные черновики.** Приложение читает страницы черновиков и добавляет к ним медиа, имеющиеся на текущем устройстве. При создании сначала идёт сетевой запрос. После ответа приложение может несколько раз проверить видимость сохранённого черновика в читаемом списке и затем обновляет кэш. Черновик с другого устройства остаётся доступен для просмотра с явным состоянием отсутствующего локального медиа. Закладки также идут через сетевую мутацию, с оптимистическим флагом и откатом при ошибке. [Чтение черновиков](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/view/com/composer/drafts/state/queries.ts#L21-L50) · [Сохранение и проверка видимости](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/view/com/composer/drafts/state/queries.ts#L119-L254) · [Недоступное локальное медиа](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/view/com/composer/drafts/DraftItem.tsx#L100-L132) · [Мутация закладки](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/state/queries/bookmarks/useBookmarkMutation.ts#L25-L65)

[Проверка видимости черновика после сохранения и обновление списка](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/view/com/composer/drafts/state/queries.ts#L234-L242)

```ts
if (!didObserveSave) {
// …
  logger.warn('Saved draft not yet visible in drafts list', {draftId})
}

await queryClient.invalidateQueries({queryKey: DRAFTS_QUERY_KEY})
```

**Как реплицируются публичные данные.** AT Protocol описывает полный экспорт публичного репозитория в CAR и возобновляемый firehose для PDS, relay и других потребителей. В проверенном приложении CAR вызывается для ручного экспорта. Публикация идёт в PDS, а читаемое представление AppView может догнать запись позже. [AT Protocol Sync](https://atproto.com/specs/sync#repository-event-stream) · [Ручной экспорт](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/screens/Settings/components/ExportCarDialog.tsx#L30-L48) · [Запись в PDS](https://github.com/bluesky-social/social-app/blob/8e989feabcabeebea2e84b8447200d15599b3ea0/src/lib/api/index.ts#L182-L202)

**Что переносим.** Изолируем чтения и кэш по аккаунту, проверяем принадлежность запоздавшего ответа и показываем полученный результат даже при отсутствии связанной задачи. Аналог недостающего медиа в Steady — запись фокуса, у которой локально нет задачи. Офлайн-сохранение самого результата должно подтверждаться транзакцией SQLite. Поведение сетевого создания черновика в Bluesky подходит только для данных, которые продукт может потребовать сохранить онлайн.

## Предлагаемая схема Steady

| Зона | Назначение |
| --- | --- |
| Electron main и SQLite | Хранят локальные задачи, активную сессию, историю, очередь и курсор. Результат и задание на отправку записываются одной транзакцией. Renderer получает уже сохранённое состояние через команды и события preload. |
| Focus и PostgreSQL | После проверки авторизации хранят подтверждённые результаты. Пара `(account_id, result_uuid)` уникальна. Повтор с теми же данными возвращает подтверждение уже записанного результата, конфликт содержимого получает явную ошибку. |
| Чтение истории | `GET` по непрозрачному курсору аккаунта возвращает следующую страницу. Клиент проверяет исходную позицию и контекст аккаунта, затем одной транзакцией применяет данные и сохраняет курсор. Новый Mac может догружать историю фоном, пока уже загруженные результаты доступны в отчёте. |
| Запуск обмена | Фоновый процесс запускает отправку и чтение после входа, старта приложения с действующей сессией и восстановления сети. Повторяемые ошибки получают задержку. При смене аккаунта старые операции сохраняют исходного владельца, а устаревшие ответы отбрасываются с безопасным повтором. |

**Порядок на сервере.** Позиция истории относится к порядку фиксации, а фактическая дата относится к отчёту. Если PostgreSQL выдаст одной транзакции `41`, другой `42`, а `42` зафиксируется первой, клиент может пропустить `41`. Для MVP предлагается обновлять строку счётчика аккаунта в той же транзакции, что и запись результата. Все пути пополнения истории подчиняются одному правилу, включая импорт. Пока результаты доступны целиком и хранятся как добавляемые записи, источником страниц может служить таблица результатов. [PostgreSQL sequence functions](https://www.postgresql.org/docs/18/functions-sequence.html) · [PostgreSQL row locks](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS) · [Разбор курсора и ACK](archive/2026-11-23-steady-local-server-sync.md#получение-истории)

**Повтор после сбоя.** У результата один стабильный UUID на устройстве и в Focus. После потери подтверждения повторяется исходная операция. Если результат уже пришёл через чтение, отчёт всё равно учитывает его один раз. Квитанция отправки относится только к своей записи и не двигает курсор чтения. SQLite даёт атомарность локальных пар «результат и очередь» и «страница и курсор». [SQLite transactions](https://www.sqlite.org/lang_transaction.html) · [PostgreSQL INSERT](https://www.postgresql.org/docs/18/sql-insert.html)

**Границы будущего расширения.** При появлении межустройственного редактирования задач сначала нужны правила для офлайн-конфликтов, удаления и восстановления, правок повторов и перемещения между проектами. Тогда имеет смысл сравнить прикладные версии и журнал изменений с готовым движком. Для результатов фокуса ядро решения уже проверяется двумя HTTP-путями и локальной SQLite. Push можно добавить как сигнал о наличии новых данных, сохранив тот же путь догрузки. [Механизмы PowerSync](https://powersync.com/sync-postgres) · [MVP Steady](../MVP.md#за-пределами-mvp)

## Срезы и проверки

1. **Доставка одного результата.** Завершить сессию без сети, перезапустить Mac, восстановить сеть, потерять первый ответ после серверного коммита и повторить. В SQLite и Focus остаётся по одной записи с тем же UUID. Поздний ответ аккаунта A не меняет историю, курсор и очередь B.
2. **Дочитывание на втором Mac.** Записать один результат на другом устройстве во время постраничной загрузки, другой доставить задним числом. Прервать применение страницы и повторить. Оба результата присутствуют по одному разу, старый результат попадает на свой календарный день, курсор соответствует сохранённой странице.
3. **Добровольный перенос.** Прервать перенос на границе локального и серверного коммитов, возобновить конкретную операцию исходного аккаунта. Сохранены принадлежность, связи и идентификаторы, история сходится без дублей. Обработка активной гостевой сессии требует отдельного продуктового решения. [Гостевой перенос](../adr/0007-local-account-data-and-guest-import.md)

## Вопрос к контракту Focus

Подпись результата с другого устройства при отсутствии самой задачи. Рекомендация — показать сохранённое название и связать запись по UUID, если задача на текущем устройстве найдётся. Момент фиксации подписи и отправляемые поля нужно закрепить в контракте.
