# Вход по HTTPS и готовые сборки

Как настроить sso, Focus и PowerSync по HTTPS для входа из приложений и как собрать Release-версии клиентов. Для повседневной разработки достаточно команд из [README](../README.md).

## Контракты входа и продления

Пути в таблице указаны относительно адреса сервиса.

| Клиент | Вход по email и паролю | Продление | Защищённое чтение в Focus |
| --- | --- | --- | --- |
| Mac, iPhone | `POST /sessions` | `POST /sessions/refresh` с JSON-полем `refresh_token` | `GET /account` с `Authorization: Bearer <JWT>` |

Обе операции возвращают пару токенов в JSON. sso и Focus могут работать на общем домене или на отдельных поддоменах. `mise run auth:smoke` проверяет этот HTTP-контракт на стенде `tooling/stand.sh`, включая ротацию, повторное предъявление и независимость сессий.

## Настройка HTTPS

Для входа нужен HTTPS и подтверждённый аккаунт в базе sso. Например, на общем домене прокси направляет `/sso/*` в sso и `/focus/*` в Focus, удаляя префикс перед передачей запроса. Для отдельных поддоменов укажите их базовые HTTPS-адреса.

| Процесс | Переменные окружения |
| --- | --- |
| sso | `SSO_ISSUER=https://steady.example/sso`, `SSO_SIGNING_KEY_FILE` — путь к закрытому RSA-ключу в PEM (2048 бит или больше). Если секреты передаются только переменными, как на Railway, задайте сам PEM в `SSO_SIGNING_KEY` вместо файла |
| Focus | `FOCUS_ISSUER` совпадает с `SSO_ISSUER`, `FOCUS_JWKS_URL=https://steady.example/sso/.well-known/jwks.json` |
| Ассистент | `ASSISTANT_ISSUER` совпадает с `SSO_ISSUER`, `ASSISTANT_JWKS_URL` – с `FOCUS_JWKS_URL`. Модель и лимиты – в [README](../README.md#модель-и-лимиты-ассистента) |
| Steady.app | `STEADY_SSO_ORIGIN=https://steady.example/sso`, `STEADY_FOCUS_ORIGIN=https://steady.example/focus`, `STEADY_SYNC_ORIGIN=https://steady.example/sync`, `STEADY_ASSISTANT_ORIGIN=https://steady.example/assistant` |

При частном центре сертификации задайте приложению `STEADY_API_CA_FILE` с PEM-сертификатом центра, а процессам Focus и Ассистента — доверенный bundle через `SSL_CERT_FILE`. При смене ключа sso может опубликовать дополнительные открытые ключи из файла JWKS в `SSO_ADDITIONAL_JWKS_FILE`. Опубликуйте новый ключ до переключения подписи и сохраняйте предыдущий до истечения выданных им JWT.

### Письма sso

Регистрация и восстановление пароля отправляют код письмом. Без настроек ниже sso работает, а эти операции отвечают `503`. О неполных настройках sso пишет в журнал при запуске: `Mail is off: …`.

| Переменная | Значение |
| --- | --- |
| `SSO_MAIL_TRANSPORT` | `resend` — HTTP API Resend, `smtp` — SMTP без входа, для Mailpit |
| `SSO_MAIL_FROM` | Отправитель, например `Steady <no-reply@steady.example>`. Домен подтверждается в Resend |
| `SSO_RESEND_API_KEY` | Ключ Resend с правом отправки, только для `resend` |
| `SSO_SMTP_URL` | Адрес вида `smtp://mailpit:1025`, только для `smtp` |

Compose и стенд отправляют письма в Mailpit. В Compose они видны на `http://127.0.0.1:8025`, порт меняет `STEADY_MAIL_PORT`. Команде, запущенной на стенде, адрес Mailpit передаёт `STEADY_MAIL_ORIGIN`, письма читаются через `/api/v1/search` и `/api/v1/message/<ID>`.

В production почту включает #191. `.railway/railway.ts` владеет переменными сервисов, поэтому порядок такой: сначала человек задаёт `SSO_RESEND_API_KEY` и `SSO_MAIL_FROM` в панели Railway, затем PR добавляет в `env` сервиса sso четыре строки и включает отправку:

```ts
SSO_MAIL_TRANSPORT: "resend",
SSO_MAIL_FROM: preserve(),
SSO_RESEND_API_KEY: preserve(),
RAILWAY_DEPLOYMENT_DRAINING_SECONDS: "25",
```

Последняя строка даёт sso время при остановке дослать письма, на запросы которых он уже ответил. Без неё выкладка может их потерять.

### Вход через Google

Вход через Google ведёт sso ([ADR-0017](adr/0017-google-and-apple-sign-in.md)). Без настроек ниже sso работает, а вход через Google отвечает `503 provider_unavailable`. О неполных настройках sso пишет в журнал при запуске: `Google is off: …`.

| Переменная | Значение |
| --- | --- |
| `SSO_GOOGLE_CLIENT_ID`, `SSO_GOOGLE_CLIENT_SECRET` | OAuth client типа Web application в [Google Cloud](https://console.cloud.google.com/auth/clients) |
| `SSO_GOOGLE_STAND_IN` | Адрес подставного Google, только для тестов и стенда |

В Google Cloud укажите адрес возврата `<SSO_ISSUER>/sign-in/google/callback`, знак в знак. Ключ подписи sso требует HTTPS, поэтому адрес для разработки – `https://localhost:8443/sso/sign-in/google/callback`: его даёт `mise run assistant:try`, ключи она берёт из `.env`. Браузер предупредит о её сертификате.

Из браузера человек возвращается в приложение по адресу из списка sso: `app.steady.desktop:/sign-in` на Mac и `app.steady.mobile:/sign-in` на телефоне.

**Возврат на Mac.** Схему `app.steady.desktop` macOS узнаёт из `Info.plist` упакованного приложения (`protocols` в `electron-builder.yml`). Запуск через `mise run desktop:dev` её не имеет: возврат проверяйте в упакованном Steady. Если на Mac несколько копий Steady, ссылку может получить любая. Та, что не работает с данными, передаёт адрес работающей и закрывается. Секрет начатого входа лежит в папке данных, в `provider-sign-in.enc`.

**Подставной Google** – `backend/services/sso/tests/google_stand_in.py`. Стенд запускает его сам. Откройте `authorization_url`, который вернул sso: на странице выбирается человек, отмена или сбой. То же без страницы делают параметры, добавленные к этому адресу:

| Параметр | Значение |
| --- | --- |
| `person` | `gmail`, `workspace`, `workspace-unverified`, `other`, `other-unverified` |
| `sub`, `email`, `hd`, `email_verified` | Заменяют данные выбранного человека |
| `fault` | `refusal` – человек отказался, `failure` – Google не ответил. Остальные значения портят ID token, список в файле |

В production подставной адрес не действует. sso принимает его, только если `SSO_ISSUER` указывает на `localhost`, `127.0.0.1` или домен `.test`, иначе выключает вход через Google и пишет об этом в журнал. Выдать production за такой адрес нельзя: `SSO_ISSUER` записан в каждом токене, и его сверяют Focus и Ассистент.

### Откат sso

Миграции `0005` и `0006` только добавляют таблицы и допускают новое назначение кода, поэтому прежний код работает и с новой схемой. Но `alembic upgrade head` перед запуском не найдёт ревизию базы, если в коммите нет её файла, и выкладка остановится. Откатывайте коммитом, который возвращает код и оставляет файлы `0005_email_codes.py` и `0006_provider_sign_in.py`. `alembic downgrade` при работающем новом коде не запускайте: он удалит таблицы, которые читает вход.

После отката до входа через Google человек с аккаунтом без пароля задаёт пароль через «Забыли пароль?». До этого вход по паролю отвечает ему как при неверном пароле. Привязки остаются в базе и заработают после возврата нового кода. `alembic downgrade` до `0005` удаляет их насовсем.

### Аккаунт без письма

Подтверждённый аккаунт создаёт команда в `backend/services/sso` с настроенным `SSO_DATABASE_URL` после миграций sso. Она запросит пароль и выведет идентификатор аккаунта.

```sh
PYTHONPATH=src uv run python -m sso.accounts test@example.test
```

Сквозные проверки запускают приложение с временным профилем и тестовым Keychain Electron. Запуск в режиме разработки тоже использует тестовый Keychain: неподписанный Electron иначе спрашивает пароль от Связки ключей при каждом запуске. Упакованный Steady использует системную Связку ключей macOS. Поэтому у них разные папки данных: `~/Library/Application Support/Steady` у упакованного приложения и `~/Library/Application Support/@steady/desktop` у запуска в режиме разработки.

## Адреса серверов

Упакованный Steady.app подключается к production, запуск через `mise run desktop:dev` – к сервисам на этом компьютере. Адреса production лежат в `productionOrigins` (`frontend/packages/native-session/model/production-origins.ts`). Это поддомены `steadyamal.com`: DNS в Cloudflare без прокси (DNS only), домены подключены к сервисам в панели Railway. Другие адреса задают `STEADY_SSO_ORIGIN`, `STEADY_FOCUS_ORIGIN`, `STEADY_SYNC_ORIGIN` и `STEADY_ASSISTANT_ORIGIN` при запуске; проверки без первых трёх не начинаются, чтобы не писать в production. Исключение – `assistant:production` и `assistant:phone`, у них там [свой аккаунт](assistant-production.md#проверить-в-собранном-steadyapp). Пустой `STEADY_ASSISTANT_ORIGIN` убирает Ассистента: приложение работает как прежде, а кнопки и ⌘J нет. Как Ассистент работает в production – в [отдельном документе](assistant-production.md).

## Подпись Steady.app

Связка ключей узнаёт упакованный Steady от сборки к сборке только по постоянной подписи. `mise run desktop:package` подписывает приложение первым сертификатом Apple Development из Связки ключей. Другой сертификат задаёт `STEADY_SIGNING_IDENTITY` — его имя или SHA-1 из `security find-identity -v -p codesigning`.

Сертификат создаётся в Xcode: Settings → Accounts → выберите Apple ID → Manage Certificates → «+» → Apple Development. Подойдёт бесплатная учётная запись Apple.

Без сертификата, как в CI, сборка подписывает приложение ad-hoc и предупреждает об этом в конце вывода. У такой подписи каждая сборка новая, поэтому после пересборки Steady снова спросит пароль от Связки ключей.

Ключ сессии хранится в Связке ключей в записи «Steady Safe Storage». Если её создала ad-hoc сборка, первая подписанная сборка один раз спросит пароль: нажмите «Разрешать всегда», и следующие сборки будут читать сессию без запроса.

## Готовая мобильная сборка

Релизная сборка подключается к production (`productionOrigins` в `@steady/native-session`), сборка для разработки – к сервисам на этом компьютере. Другие адреса Expo читает во время сборки из `EXPO_PUBLIC_STEADY_SSO_ORIGIN`, `EXPO_PUBLIC_STEADY_FOCUS_ORIGIN`, `EXPO_PUBLIC_STEADY_SYNC_ORIGIN` и `EXPO_PUBLIC_STEADY_ASSISTANT_ORIGIN` (пустая оставляет приложение без Ассистента): устройство должно открывать их по HTTPS. Запускайте команды из корня репозитория.

```sh
# Собрать и поставить на iPhone, подключённый кабелем или по той же Wi-Fi
mise run mobile:iphone

# Собрать iOS .app для симулятора
mise exec -- pnpm --dir frontend/apps/mobile ios --configuration Release \
  --device generic --no-bundler --output test-results/release/ios-build

# Собрать и установить Android Release. APK сохраняется в android/app/build/outputs/apk/release/.
mise exec -- pnpm --dir frontend/apps/mobile android --variant release --no-bundler
```

### Настоящий iPhone

`mise run mobile:iphone` собирает релизную сборку, проверяет, что она знает адреса production, ставит её на iPhone и печатает, до какого числа действует подпись. Задачи и вход на телефоне остаются. `mise run mobile:iphone build` только собирает, телефон не нужен.

- Нужны Xcode с вашим Apple ID и сертификат [Apple Development](#подпись-steadyapp). Команду Apple скрипт берёт из сертификата, другую задаёт `STEADY_APPLE_TEAM`.
- Телефон должен быть разблокирован, с включённым «Режимом разработчика»: «Настройки» → «Конфиденциальность и безопасность».
- С бесплатным Apple ID приложение запускается **семь дней**, потом iOS его не открывает. Запустите команду ещё раз: данные не пропадут.
- Если iOS не доверяет разработчику: «Настройки» → «Основные» → «VPN и управление устройством» → ваш Apple ID → «Доверять».

### Android с другими адресами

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
