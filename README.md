# Steady

Steady объединяет задачи, календарь, фокус и отчёты. Первый клиент — Electron для macOS, следующий этап — React Native. [Требования MVP](docs/MVP.md) · [Архитектура клиентов](docs/adr/0011-electron-react-native.md) · [Утверждённый дизайн macOS](docs/design/steady-current-design.md)

## Где работать

| Задача | Каталог |
| --- | --- |
| Приложения Electron, React Native и веб | `frontend/apps/desktop/`, `frontend/apps/mobile/`, `frontend/apps/web/` |
| Общие клиентские библиотеки и UI | `frontend/packages/` |
| Аккаунт и вход, задачи и фокус | `backend/services/sso/`, `backend/services/focus/` |
| Изменение API сразу в сервисе и клиенте | Корень репозитория. Экспортированные схемы OpenAPI размещаются в `contracts/`. |

Чтобы восстановить скиллы из `skills-lock.json`, запустите `npx skills@1.8.1 install --frozen-lockfile -a codex` из корня репозитория. Скиллы устанавливаются в `.agents/skills/`. Claude Code читает их через симлинк `.claude/skills` → `../.agents/skills`, поэтому отдельно ставить их для Claude Code не нужно.

## Локальный запуск sso, Focus и веб-клиента

Понадобятся mise и запущенный Docker с Compose v2. Команды запускаются из корня репозитория.

```sh
mise trust
mise install
mise run setup
mise run hooks:install
mise run backend:dev
mise run web:dev
```

Откройте веб-клиент на `http://127.0.0.1:5173`. Vite проксирует проверки готовности к каждому сервису. Статусы обновляются независимо.

| Сервис | Локальный адрес проверки | Порт Compose | Адрес для Vite |
| --- | --- | --- | --- |
| sso | `http://127.0.0.1:8001/health/ready` | `STEADY_SSO_PORT` | `STEADY_SSO_ORIGIN` |
| Focus | `http://127.0.0.1:8002/health/ready` | `STEADY_FOCUS_PORT` | `STEADY_FOCUS_ORIGIN` |
| PowerSync | `http://127.0.0.1:8003/probes/readiness` | `STEADY_SYNC_PORT` | — |

При смене порта Compose задайте соответствующий адрес Vite без пути `/health/ready`. Оба порта опубликованы на loopback.

Веб-интерфейс использует Tailwind CSS v4 и shadcn/ui. Конфигурация компонентов находится в `frontend/apps/web/components.json`, токены темы — в основном CSS-файле веб-клиента.

Compose использует один экземпляр PostgreSQL и отдельные базы и роли для sso и Focus. При первом запуске обновлённого окружения Compose добавляет его базу и роль в существующий том PostgreSQL. Чтобы обновить окружение с одним sso, выполните `mise run setup` и `mise run backend:dev` после обновления ветки. База sso переиспользуется.

Оба сервиса применяют свои миграции Alembic перед запуском. Изменения в исходниках подхватываются автоматически. Команда `mise run backend:down` останавливает окружение и сохраняет том базы. Команда `mise run sso:dev` запускает sso и PostgreSQL с той же настройкой ролей.

### Проверки

`mise run hooks:install` устанавливает Git-хуки через Lefthook. При коммите они проверяют пробелы в индексе, форматирование и линт изменённых файлов фронтенда и Python-сервисов. При `git push` запускается `mise run check` с проверкой типов, тестами и проверкой OpenAPI. Тесты Focus поднимают временный PostgreSQL в Docker, если не задан `FOCUS_TEST_DATABASE_URL` с адресом пустой тестовой базы. Форматтеры в хуках работают в режиме проверки.

```sh
mise exec -- pnpm --dir frontend/apps/web exec playwright install chromium
mise run verify
```

`verify` повторяет проверки CI: быстрый `check` и сквозные `web:smoke`, `auth:smoke` и `sync:smoke` на изолированных стендах в Docker. Сквозные проверки не входят в `check`, который запускается при каждом `git push`. После изменения публичного HTTP-контракта запустите `mise run contracts:export`, чтобы обновить схемы sso и Focus. Каждый сервис сохраняет отчёт pytest в своём `coverage.xml`. Отчёт Vitest находится в `frontend/apps/web/coverage/`.

`web:smoke` собирает веб и запускает Playwright с временным Compose-проектом. Сценарий проверяет сохранность существующих данных sso, изоляцию ролей и независимость статусов при недоступности Focus или его базы. При остановке общего PostgreSQL оба статуса меняются на «Недоступен». Chromium в CI устанавливается вместе с системными зависимостями. Если порт 4173 занят, задайте `STEADY_WEB_SMOKE_PORT`.

### MCP для локальных проверок

Codex читает `.codex/config.toml` из доверенного worktree. Playwright и Maestro запускаются через `mise` из текущего checkout. Для нового worktree выполните `mise trust` и `mise install`. Для Maestro локально нужны Maestro и JDK 17, а для управления устройствами — Xcode или Android SDK. После обновления конфига откройте новую сессию Codex. Подключённые серверы видны в `codex mcp list`.

## Electron на macOS

Из корня репозитория запустите backend и Electron.

```sh
mise run setup
mise run backend:dev
mise run desktop:dev
```

Команда `mise run desktop:package` создаёт `Steady.app` в `frontend/apps/desktop/release/`. Это локальная сборка с ad-hoc подписью. Команда `mise run desktop:smoke` открывает собранное приложение и проверяет оба API через preload и IPC. Измените `STEADY_SSO_ORIGIN` или `STEADY_FOCUS_ORIGIN`, если локальные API слушают другие порты.

GitHub Actions на macOS запускает приложение из упакованного архива с локальными HTTP-заглушками. Сквозная проверка с Compose выполняется командой `mise run desktop:smoke` при запущенном backend.

### Контракты входа и продления

Пути в таблице указаны относительно адреса сервиса. Веб-клиент обращается к sso и Focus через общий HTTPS-origin и префиксы `/api/sso` и `/api/focus`.

| Клиент | Вход по email и паролю | Продление | Защищённое чтение в Focus |
| --- | --- | --- | --- |
| Mac, iPhone | `POST /sessions` | `POST /sessions/refresh` с JSON-полем `refresh_token` | `GET /account` с `Authorization: Bearer <JWT>` |
| Браузер | `POST /web/sessions` | `POST /web/sessions/refresh` с refresh cookie | `GET /account` с access cookie |

Обе нативные операции возвращают пару токенов в JSON. Обе веб-операции возвращают `204` и устанавливают две host-only cookies с `Secure`, `HttpOnly` и `SameSite=Strict`. Для защиты от CSRF sso сверяет заголовок `Origin` обеих веб-операций с `SSO_WEB_ORIGIN` (например, `https://steady.example`). Переменную задают процессу sso. Для refresh cookie задайте `SSO_WEB_SESSION_PATH`, если внешний путь с учётом прокси отличается от `/api/sso/web/sessions`. Общий публичный хост нужен браузеру, чтобы передать access cookie в Focus. Нативные клиенты также поддерживают отдельные поддомены.

Команда `mise run auth:smoke` проверяет оба HTTP-контракта через HTTPS с изолированной базой PostgreSQL, включая ротацию, повторное предъявление и независимость сессий.

### Вход из «Сегодня»

Для входа нужен HTTPS и подтверждённый аккаунт в базе sso. Например, на общем домене прокси направляет `/sso/*` в sso и `/focus/*` в Focus, удаляя префикс перед передачей запроса. Для отдельных поддоменов укажите их базовые HTTPS-адреса.

| Процесс | Переменные окружения |
| --- | --- |
| sso | `SSO_ISSUER=https://steady.example/sso`, `SSO_SIGNING_KEY_FILE` — путь к закрытому RSA-ключу в PEM (2048 бит или больше) |
| Focus | `FOCUS_ISSUER` совпадает с `SSO_ISSUER`, `FOCUS_JWKS_URL=https://steady.example/sso/.well-known/jwks.json` |
| Steady.app | `STEADY_SSO_ORIGIN=https://steady.example/sso`, `STEADY_FOCUS_ORIGIN=https://steady.example/focus`, `STEADY_SYNC_ORIGIN=https://steady.example/sync` |

При частном центре сертификации задайте приложению `STEADY_API_CA_FILE` с PEM-сертификатом центра, а процессу Focus — доверенный bundle через `SSL_CERT_FILE`. При смене ключа sso может опубликовать дополнительные открытые ключи из файла JWKS в `SSO_ADDITIONAL_JWKS_FILE`. Опубликуйте новый ключ до переключения подписи и сохраняйте предыдущий до истечения выданных им JWT.

Для изолированной локальной проверки запустите Docker, затем выполните из корня:

```sh
mise run setup
mise run desktop:package
mise run desktop:auth-smoke
```

Команда поднимает временный PostgreSQL, запускает оба API с HTTPS и создаёт подтверждённый аккаунт. Упакованный клиент запускается с временным профилем и тестовым Keychain Electron. В обычном запуске Steady использует системную Связку ключей macOS.

Для проверки с уже настроенным HTTPS-окружением примените миграции sso, затем выполните в `backend/services/sso` с настроенным `SSO_DATABASE_URL`:

```sh
PYTHONPATH=src uv run python -m sso.accounts test@example.test
```

Команда запросит пароль и выведет идентификатор аккаунта. Для проверки соберите приложение, задайте `STEADY_TEST_EMAIL`, `STEADY_TEST_PASSWORD` и `STEADY_TEST_ACCOUNT_ID` для этого аккаунта и запустите `mise run desktop:auth-smoke`. Проверка использует временный профиль, пробует неверный пароль, входит с верным и сверяет ответ Focus после полного перезапуска.

### Задачи аккаунта через PowerSync

Focus публикует таблицы задач для логической репликации, PowerSync Service раздаёт каждому аккаунту только его строки. Клиент получает от sso отдельный токен синхронизации (`POST /sync-tokens` с access-токеном Focus) и передаёт его PowerSync. Focus этот токен не принимает. Steady.app хранит локальную копию каждого аккаунта в `accounts/<id>/tasks.sqlite` профиля и показывает её в «Сегодня», в том числе без сети.

Созданная в «Сегодня» задача сразу попадает в локальную базу аккаунта и очередь PowerSync. Очередь отправляется в Focus по одной транзакции через `POST /task-changes` с `Authorization: Bearer <JWT>`. Каждая операция несёт UUID от клиента. Focus применяет транзакцию целиком в PostgreSQL и запоминает исход каждой операции, поэтому повтор после потерянного ответа не создаёт дубликат. Владелец задачи берётся только из токена. Изменить чужую строку нельзя, а выполнение, привязанное к чужой задаче, получает тот же отказ, что и привязанное к несуществующей.

Отметка и снятие выполнения в «Сегодня» на Mac и iPhone тоже сразу записываются локально и уходят в Focus операцией `patch` с ожидаемой ревизией поля `completed` (ADR-0012). Ревизию клиент берёт из синхронизированной строки: publication и Sync Stream передают `completed_revision`. Если отметку меняют снова до ответа Focus, следующая операция ссылается на предыдущую в `_metadata` и получает ревизию из её подтверждения. Поэтому повторные отметки без сети не конфликтуют между собой. Focus применяет изменение, только если ревизия поля совпала. Иначе он ничего не меняет и отвечает `conflict` с подтверждённым значением и его ревизией. Правки разных полей объединяются. Повтор операции с тем же UUID возвращает первый ответ.

### Состояния доставки задач

У каждой задачи в «Сегодня» на Mac и iPhone видно, дошло ли её изменение до Focus:

- «Ожидает отправки» — у строки задачи или её выполнения есть операции в очереди PowerSync, или Focus уже принял изменение, но устройство ещё не получило контрольную точку с ним. Подпись исчезает вместе с этой контрольной точкой.
- «Войдите для синхронизации» — последняя попытка отправки не нашла сессии устройства: sso закрыл её или отказался продлить. Изменения остаются в очереди и уходят сами после входа в тот же аккаунт.
- «Не отправлено: сервер отклонил изменение» или «…не принял данные» — окончательный отказ Focus (`rejected` или `422`).
- «Конфликт: на сервере задача выполнена» или «…не выполнена» — Focus хранит другую отметку с другого устройства (ADR-0012).

Сеть, таймаут, `5xx` и прочие ошибки оставляют транзакцию в очереди. Пакет повторяет её через 1, 2, 4… секунды, не чаще раза в минуту, а при восстановлении соединения с PowerSync — сразу. На `401` сессия устройства сначала продлевает токен, и отправка повторяется. Окончательный отказ и конфликт завершают транзакцию, чтобы она не задерживала другие задачи. Локальное значение и причина остаются в локальной таблице `unaccepted_changes` файла аккаунта. Конфликт хранит и подтверждённое значение. Такая задача показывает своё локальное значение, а отметку на этом устройстве нельзя изменить: выбор между вариантами относится к следующему этапу. Если подтверждённое значение совпадает с локальным, конфликт не показывается.

Если sso закрыл сессию устройства, приложение не переходит в гостевой режим. «Сегодня» продолжает показывать задачи этого аккаунта из локальной копии, меню аккаунта предлагает войти снова, а «Выйти» переводит в гостевой режим.

При выходе или входе в другой аккаунт пространство задач прежнего аккаунта закрывается до завершения сессии. Его команды и выборки больше не принимаются, синхронизация отключается, файл закрывается без очистки (`disconnectAndClear()` не используется). Ответ Focus, пришедший уже закрытому пространству, отбрасывается. Транзакция остаётся в файле, а повтор после следующего входа получает от Focus сохранённый исход. Очередь A никогда не уходит с токеном B. После входа в A файл открывается, и отправка продолжается. Если у аккаунта есть неотправленные изменения, «Выйти» сначала предупреждает, что они сохранены на этом устройстве и будут отправлены после входа в этот аккаунт. Выйти всё равно можно, в том числе из состояния «Войдите для синхронизации». Изменения, которые Focus окончательно не принял, больше не отправляются и в предупреждении не учитываются.

`mise run backend:dev` поднимает PowerSync вместе с API. Для PowerSync сервер PostgreSQL запускается с `wal_level=logical`; после обновления ветки пересоздайте контейнер `postgres` командой `mise run backend:dev`. Конфигурация сервиса находится в `infra/powersync/service.yaml`. Приложение отправляет токен синхронизации только по HTTPS, поэтому для входа задайте `STEADY_SYNC_ORIGIN` с HTTPS-адресом PowerSync.

На iPhone задачи аккаунта приходят через PowerSync React Native SDK с SQLite op-sqlite. Каждый аккаунт хранит копию в `Library/accounts/<id>/tasks.sqlite` приложения, гость сохраняет локальную демонстрационную задачу. Токен синхронизации приложение получает через ту же сессию устройства. Адрес PowerSync задаётся при сборке переменной `EXPO_PUBLIC_STEADY_SYNC_ORIGIN` с HTTPS-адресом. По умолчанию это порт `8003` того же хоста, что у sso и Focus.

Изолированные проверки с Docker:

```sh
mise run sync:smoke            # критерии MVP 27–30: два клиента пакета на Node в роли Mac и iPhone
mise run desktop:package
mise run desktop:sync-smoke    # то же и упакованный Steady.app: живое обновление, отметки, изоляция, офлайн, состояния доставки, выход
mise run mobile:sync-smoke     # Release-сборка iOS на новом симуляторе, Maestro и упакованный Steady.app, смена аккаунта A → B → A
```

`sync:smoke` проверяет критерии MVP 27–30 без сборки приложений и входит в `mise run verify` и CI. Два клиента `@steady/task-sync` на Node играют Mac и iPhone. У каждого своя сессия устройства из `@steady/native-session` и отдельный файл SQLite на каждый аккаунт. iPhone обращается к стенду через `tooling/device-link.mjs`, поэтому проверка может отключить сеть только у телефона. Задача, созданная на Mac, приходит на iPhone. Отметка на iPhone и снятие на Mac появляются в открытом списке другого устройства без переоткрытия. Без сети отметка на iPhone сразу видна с подписью «Ожидает отправки», сохраняется после переоткрытия базы и появляется на Mac после восстановления связи. Затем `device-link.mjs` отвечает телефону как после закрытия сессии в sso. Снятие отметки показывает «Войдите для синхронизации», не уходит в Focus и после восстановления связи, а после входа в A появляется на Mac. На обоих устройствах и в Focus у задачи одно выполнение. Дальше iPhone без сети отмечает задачу, получает предупреждение о неотправленной отметке и выходит из A, а Mac остаётся в A. После входа в B «Сегодня» телефона показывает только задачу B, а отметка A не уходит в Focus. Focus отклоняет изменение B для выполнения A, хотя B знает его идентификатор и ревизию, и новое выполнение B для задачи A. После выхода из B и входа в A отметка доставляется и появляется на Mac. В конце проверка отправляет в Focus одну операцию дважды и операцию с устаревшей ревизией: повтор не меняет выполнение второй раз, а устаревшая правка получает конфликт с подтверждённым значением. Проверка занимает около 30 секунд.

`desktop:sync-smoke` также создаёт задачу и ставит отметку без сети. Обе показывают «Ожидает отправки», в том числе после перезапуска. После возвращения сети они доходят до Focus, и подпись исчезает. Затем Steady.app открывается через `tooling/device-link.mjs`, который отвечает `401` за sso и Focus, как после закрытия сессии в sso. «Сегодня» сохраняет задачи A, а отметка показывает «Войдите для синхронизации», в том числе после перезапуска. После входа в A она доходит до Focus. При выходе из закрытой сессии приложение предупреждает об ожидающей отметке. Наконец, Steady.app без сети снимает отметку и выходит из A после предупреждения. Снятие не уходит в Focus, пока приложение не войдёт в A снова, а после входа доставляется.

`mobile:sync-smoke` поднимает тот же стенд, собирает Release-сборку iOS с его адресами и устанавливает её на временный симулятор с доверенным центром сертификации стенда. Maestro входит в аккаунт A и видит его задачу из Focus. Затем видит новую задачу A в открытом «Сегодня» без перезапуска. Дальше упакованный Steady.app входит в тот же аккаунт и создаёт задачу. iPhone отмечает её, и отметка появляется в открытом списке на Mac. Mac снимает отметку, и снятие появляется в открытом списке на iPhone. Поэтому перед проверкой нужен `mise run desktop:package`. iPhone обращается к стенду через `tooling/device-link.mjs`, поэтому проверка может отключить сеть только у телефона. Без сети отметка на iPhone видна сразу с подписью «Ожидает отправки» и сохраняется после перезапуска. После восстановления связи подпись исчезает, и отметка появляется на Mac. Затем ссылка отвечает как после закрытия сессии в sso. После перезапуска iPhone предлагает войти, снятие отметки показывает «Войдите для синхронизации» и появляется на Mac после входа в A. Затем iPhone без сети отмечает задачу и выходит из A после предупреждения о неотправленной отметке, а Mac остаётся в A. После восстановления связи iPhone входит в B. «Сегодня» B показывает только задачу B, а отметка A не уходит в Focus. Focus отклоняет изменение B для выполнения A, хотя B знает его идентификатор и ревизию. После выхода из B без предупреждения и входа в A отметка снова видна, доставляется и появляется на Mac. После остановки sso, Focus и PowerSync проверка перезапускает приложение и видит те же задачи из локальной копии. Задача аккаунта B в списке A не появляется. Нужны Xcode, CocoaPods, Maestro 2.13.0 и JDK 17. Тип устройства и среду можно передать аргументами из `xcrun simctl list`, например `mise run mobile:sync-smoke com.apple.CoreSimulator.SimDeviceType.iPhone-17 com.apple.CoreSimulator.SimRuntime.iOS-27-2`. Журнал сборки и результаты Maestro остаются во временном каталоге, путь к нему скрипт выводит в начале.

## React Native на iOS и Android

Для iOS установите Xcode 26.4 или новее с симулятором. Для Android установите Android Studio, JDK 17, Android SDK Platform 37 и образ эмулятора API 36. Запустите нужный симулятор или эмулятор, затем выполните команды из корня репозитория.

```sh
mise run setup
mise run backend:dev
mise run mobile:ios      # или mise run mobile:android
```

На каждой платформе Steady показывает отдельный статус sso и Focus. `localhost` на симуляторе iOS и `10.0.2.2` на эмуляторе Android ведут к портам Compose на компьютере.

| Платформа | sso | Focus |
| --- | --- | --- |
| iOS Simulator | `http://localhost:8001` | `http://localhost:8002` |
| Android Emulator | `http://10.0.2.2:8001` | `http://10.0.2.2:8002` |

При запуске Compose с другими портами задайте приложению `EXPO_PUBLIC_STEADY_SSO_ORIGIN` и `EXPO_PUBLIC_STEADY_FOCUS_ORIGIN` с соответствующими адресами без `/health/ready`. Перед сменой адресов перезапустите Metro. Expo публикует эти переменные в JS-бандле, используйте их только для адресов.

`mise run mobile:check` запускает TypeScript и Jest. `mise run mobile:bundle` собирает JS для iOS и Android. GitHub Actions выполняет обе команды в каждом PR.

Мобильный workspace использует React 19.3.0 из матрицы совместимости Expo SDK 58.

Для локальной проверки установите Maestro 2.13.0 и JDK 17 и запустите Compose. Если dev-сборка уже открыта на эмуляторе и подключена к Metro, запустите сценарий из корня репозитория. Он проверит текущий экран без пересборки APK.

```sh
mise exec -- maestro --device emulator-5554 test frontend/apps/mobile/tooling/readiness.yaml
```

Для полного прогона освободите порт `8081`. Скрипт сам запустит Metro, соберёт dev-клиент и откроет Steady. UUID симулятора можно получить командой `xcrun simctl list devices booted`, серийный номер эмулятора — `adb devices`.

```sh
mise run mobile:smoke ios <UUID>
mise run mobile:smoke android emulator-5554
```

Нативная проверка выполняется локально с Compose. GitHub Actions выполняет тесты и собирает JS-бандлы обеих платформ.

### Проверка готовой мобильной сборки

Expo читает `EXPO_PUBLIC_STEADY_SSO_ORIGIN` и `EXPO_PUBLIC_STEADY_FOCUS_ORIGIN` во время сборки. Для тестового устройства можно указать доступные ему HTTPS-адреса sso и Focus. Запускайте команды из корня репозитория.

```sh
# Собрать iOS .app для симулятора
mise exec -- pnpm --dir frontend/apps/mobile ios --configuration Release \
  --device generic --no-bundler --output test-results/release/ios-build

# Собрать и установить Android Release. APK сохраняется в android/app/build/outputs/apk/release/.
mise exec -- pnpm --dir frontend/apps/mobile android --variant release --no-bundler
```

Сборка для физического iPhone компилирует нативные модули PowerSync и op-sqlite под `iphoneos`. После `expo prebuild` подставьте команду разработчика Apple:

```sh
mise exec -- pnpm --dir frontend/apps/mobile exec expo prebuild --platform ios
mise exec -- xcodebuild -workspace frontend/apps/mobile/ios/Steady.xcworkspace -scheme Steady \
  -configuration Release -destination generic/platform=iOS \
  DEVELOPMENT_TEAM=<TEAM_ID> -allowProvisioningUpdates build
```

При смене адресов API для Android пересоберите JS-бандл через Gradle командой ниже, подставив нужные адреса. `--rerun` принудительно обновляет бандл. Для тестирования локальных сервисов Compose по HTTP на `127.0.0.1` используйте `adb reverse` и эмулятор Android 17 (API 37). В примере указан `arm64-v8a`. Для другого эмулятора возьмите архитектуру из `adb -s emulator-5554 shell getprop ro.product.cpu.abi`.

```sh
mise exec -- adb -s emulator-5554 reverse tcp:8001 tcp:8001
mise exec -- adb -s emulator-5554 reverse tcp:8002 tcp:8002
EXPO_PUBLIC_STEADY_SSO_ORIGIN=http://127.0.0.1:8001 \
  EXPO_PUBLIC_STEADY_FOCUS_ORIGIN=http://127.0.0.1:8002 \
  mise exec -- bash -c 'cd frontend/apps/mobile/android && ./gradlew \
    :app:createBundleReleaseJsAndAssets --rerun :app:assembleRelease \
    -PreactNativeArchitectures=arm64-v8a'
```

Установите Maestro 2.13.0, остановите Metro и запустите симулятор или эмулятор. Если Metro использовал порт, отличный от `8081`, передайте его через `STEADY_MOBILE_METRO_PORT`, чтобы скрипт мог проверить, что сервер остановлен. Подставьте идентификатор устройства из `xcrun simctl list devices booted` или `adb devices`.

```sh
mise run mobile:smoke:release ios 'UUID_СИМУЛЯТОРА' \
  frontend/apps/mobile/test-results/release/ios-build/Steady.app
mise run mobile:smoke:release android emulator-5554 \
  frontend/apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

Чтобы проверить уже сохранённые локальные сборки, передайте их путь внутри `frontend/apps/mobile/test-results/release/`: `ios-local/Steady.app` или `android-local/Steady-android-arm64.apk`, если они есть на диске.

Проверка устанавливает указанный пакет со встроенным JS, запускает приложение напрямую и ждёт статусы «Доступен» у обоих сервисов. Используйте отдельное тестовое устройство для сборок с одним идентификатором приложения и запускайте на нём один smoke за раз. Путь к проверенной сборке, JUnit-отчёт, материалы Maestro и скриншот при успешном захвате сохраняются в `frontend/apps/mobile/test-results/release/`.

## Интерактивный макет

Макет React/Vite и каталог компонентов используют npm и собственный `package-lock.json`.

```sh
cd design/steady-focus/shadcn-prototype
npm ci
npm run dev
```

Из корня проекта доступны команды mise для установленного макета.

```sh
mise run design:check
mise run design:dev
```

## Совместимость локальных данных

Прежний клиент сохранял гостевые данные в `~/Library/Application Support/Steady/guest/steady.sqlite`. У задачи и выполнения разные UUID. В существующих базах заметка содержит RTF и текст для поиска. Сценарии сохранения и восстановления описаны в [спецификации локальных задач](docs/specs/2026-11-14-issue-2-local-tasks.md). [SQL-фикстура v13 в истории Git](https://github.com/aokzhl/steady/blob/2070c69eb0338eefd65931cf60bebf48e59defb8/apps/focus/macos/Tests/SteadyCoreTests/Fixtures/workspace-v13.sql)

## Материалы для разработки

- Продуктовые правила, порядок чтения спецификаций и границы дизайна. [Доменная документация](docs/agents/domain.md)
- Архитектурные решения по клиентам, HTTP-контрактам и локальной синхронизации. [ADR](docs/adr/) · [OpenAPI](docs/adr/0005-openapi-client-contracts.md) · [Синхронизация MVP](docs/adr/0013-powersync-and-live-views.md)
- Владелец состояния, импорты renderer и примеры клиентских сценариев. [Руководство frontend](docs/agents/frontend/README.md)

Сравнения и технические пробы собраны в [исследованиях](docs/research/). Ранние варианты и сведения о прежнем Swift-клиенте доступны в [архиве исследований](docs/research/archive/) и [архиве спецификаций](docs/specs/archive/).
