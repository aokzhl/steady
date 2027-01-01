# Steady

Steady объединяет задачи, календарь, фокус и отчёты. Первый клиент — Electron для macOS, следующий этап — React Native. [Требования MVP](docs/MVP.md) · [Архитектура клиентов](docs/adr/0011-electron-react-native.md) · [Утверждённый дизайн macOS](docs/design/steady-current-design.md)

## Где работать

| Задача | Каталог |
| --- | --- |
| Приложения Electron и React Native | `frontend/apps/desktop/`, `frontend/apps/mobile/` |
| Общие клиентские библиотеки и UI | `frontend/packages/` |
| Аккаунт и вход, задачи и фокус, Ассистент | `backend/services/sso/`, `backend/services/focus/`, `backend/services/assistant/` |
| Изменение API сразу в сервисе и клиенте | Корень репозитория. Экспортированные схемы OpenAPI размещаются в `contracts/`. |

Чтобы восстановить скиллы из `skills-lock.json`, запустите `npx skills@1.8.1 install --frozen-lockfile -a codex` из корня репозитория. Скиллы устанавливаются в `.agents/skills/`. Claude Code читает их через симлинк `.claude/skills` → `../.agents/skills`, поэтому отдельно ставить их для Claude Code не нужно.

## Локальный запуск sso, Focus и Ассистента

Понадобятся mise и запущенный Docker с Compose v2. Команды запускаются из корня репозитория.

```sh
mise trust
mise install
mise run setup
mise run hooks:install
mise run backend:dev
```

| Сервис | Локальный адрес проверки | Порт Compose |
| --- | --- | --- |
| sso | `http://127.0.0.1:8001/health/ready` | `STEADY_SSO_PORT` |
| Mailpit, письма sso | `http://127.0.0.1:8025` | `STEADY_MAIL_PORT` |
| Focus | `http://127.0.0.1:8002/health/ready` | `STEADY_FOCUS_PORT` |
| PowerSync | `http://127.0.0.1:8003/probes/readiness` | `STEADY_SYNC_PORT` |
| Ассистент | `http://127.0.0.1:8004/health/ready` | `STEADY_ASSISTANT_PORT` |

Порты опубликованы на loopback.

Compose использует один экземпляр PostgreSQL и отдельные базы и роли для sso, Focus, Ассистента и PowerSync. При каждом запуске `postgres-setup` создаёт недостающие базы и роли в томе PostgreSQL.

Сервисы применяют свои миграции Alembic перед запуском. Изменения в исходниках подхватываются автоматически. Команда `mise run backend:down` останавливает окружение и сохраняет том базы.

После `mise run backend:dev` войти в приложение нельзя: у этого sso нет ключа подписи, поэтому Focus и Ассистент отвечают `503`. Вход и чат работают после `mise run assistant:try`.

### Попробовать Ассистента

```sh
mise run assistant:try
```

Команда поднимает свои сервисы по HTTPS, создаёт аккаунт, включает его в бету Ассистента и открывает Steady. При первом открытии Ассистент спрашивает согласие, как у всех. Первый запуск собирает образы и длится несколько минут, следующие – около 20 секунд.

| | |
| --- | --- |
| Вход | `try@steady.test`, пароль `steady-try` |
| Ассистент | ⌘J или кнопка в шапке |
| Закончить | Закрыть Steady (⌘Q) или нажать ⌃C в терминале: сервисы остановятся, задачи и чаты останутся |
| Начать заново | `mise run assistant:try reset` удаляет аккаунт, задачи и чаты этой команды |
| Расходы | `mise run assistant:try expenses`, пока Steady открыт |

Настоящая модель отвечает, если в `.env` в корне есть `ASSISTANT_OPENROUTER_API_KEY`. Без ключа отвечает подставная, первая строка вывода говорит, какая. Данные команды лежат отдельно от обычного Steady и от `backend:dev`: в томе проекта Compose `steady-try` и в `~/Library/Application Support/Steady try`. Адрес занимает порт 8443, другой задаёт `STEADY_TRY_PORT`.

Второе окружение рядом с первым, с другим аккаунтом, задачами и лимитом: `STEADY_TRY_NAME=proba STEADY_TRY_PORT=8543 mise run assistant:try`. С тем же `STEADY_TRY_NAME` работают `reset` и `expenses`. Агенты пробуют только так: в окружении без имени – задачи и чаты пользователя.

Ручная проверка с ключом:

1. Спросить «Что ты умеешь?»: ответ идёт по словам, на русском, со списком.
2. Попросить длинный рассказ и нажать «Остановить»: написанное остаётся. `expenses` сначала покажет запрос «без цены», а секунд через десять – его цену.
3. Запустить `ASSISTANT_DAILY_MESSAGES=1 mise run assistant:try` и отправить два сообщения: второе вернётся в поле ввода, над ним будет причина и время.
4. Запустить с `ASSISTANT_MAX_OUTPUT_PRICE_USD=0.0001`: подходящего провайдера нет, в чате «Ответ оборвался», в `docker logs steady-try-assistant-1` – `404`.

### Модель и лимиты Ассистента

| Переменная сервиса | По умолчанию | Что задаёт |
| --- | --- | --- |
| `ASSISTANT_CHAT_MODEL` | подставная модель | Модель чата, её id в [OpenRouter](https://openrouter.ai/models). Для беты – `mistralai/mistral-5-flash`, её же берёт `assistant:try`. [Как выбирали](docs/assistant.md#сравнение-моделей) |
| `ASSISTANT_CHAT_PROVIDERS` | `mistral` | Провайдеры этой модели через запятую. Других OpenRouter не возьмёт. Их названия стоят в согласии |
| `ASSISTANT_FALLBACK_MODEL` | – | Запасная модель, для беты – `deepseek/deepseek-v4.1-flash-1214`. Пусто – первая работает одна |
| `ASSISTANT_FALLBACK_PROVIDERS` | `cohere` | Провайдеры запасной. Согласие называет их, даже пока запасной нет, чтобы не спрашивать второй раз |
| `ASSISTANT_CHAT_THINKING` | `low` | Обе модели немного рассуждают перед ответом, человек этого не видит. `none` – не рассуждают; Mistral 5 Flash без рассуждения не отвечает |
| `ASSISTANT_OPENROUTER_API_KEY` | – | Ключ, обязателен вместе с моделью |
| `ASSISTANT_EMBEDDING_MODEL` | `cohere/embed-5-fast` | Модель векторов для поиска по заметкам; без модели чата – подставная. После смены индекс собирается заново |
| `ASSISTANT_EMBEDDING_PROVIDERS` | `cohere` | Кому уходят тексты для поиска. Названы в согласии |
| `ASSISTANT_MAX_EMBEDDING_PRICE_USD` | `0.2` | Самая высокая цена векторов за миллион токенов |
| `ASSISTANT_INTERNAL_SECRET`, `FOCUS_ASSISTANT_SECRET` | – | Один секрет в двух сервисах: с ним Focus передаёт тексты задач. Без него поиск по заметкам пуст |
| `ASSISTANT_INTERNAL_ADDRESS` | `0.0.0.0:8001` | Где Ассистент ждёт Focus. Этот порт нельзя публиковать |
| `FOCUS_ASSISTANT_URL` | – | Адрес этого порта для Focus: `http://assistant:8001` |
| `ASSISTANT_DAILY_MESSAGES` | `50` | Сообщений в день на человека |
| `ASSISTANT_MONTHLY_BUDGET_USD` | `20` | Долларов в месяц на весь сервис |
| `ASSISTANT_MAX_INPUT_PRICE_USD`, `ASSISTANT_MAX_OUTPUT_PRICE_USD` | `1`, `5` | Самая высокая цена провайдера за миллион токенов запроса и ответа |
| `ASSISTANT_TIME_ZONE` | `Asia/Almaty` | Где начинаются день и месяц лимитов |

- Запрос уходит только провайдеру, который не хранит данные, поддерживает все параметры запроса, в том числе функции, и не дороже заданной цены. Если такого нет, OpenRouter отвечает `404`, а человек видит «Ответ оборвался». Для модели дороже поднимите обе цены.
- [Запасная модель](docs/assistant.md#запасная-модель) отвечает, когда первая не может. Если поменять модели местами вместе с провайдерами, согласие не изменится. Новый провайдер меняет текст, и всех спросят заново. Нового провайдера добавьте в `PROVIDERS` в `assistant/consent/providers.py`, иначе сервис не запустится.
- В кабинете OpenRouter держите выключенной запись запросов и ответов («Input & Output Logging»), а в настройках приватности выберите «ZDR only»: по умолчанию запрет хранения пропускает и провайдеров с «Safety Retention».
- Пока цена запроса неизвестна, в расход месяца входит верхняя оценка, поэтому параллельные запросы не обходят лимит. Потом её заменяет цена из ответа OpenRouter; для оборванного ответа сервис спрашивает её отдельно.
- Сообщением не считаются результаты функций и повтор ответа, который оборвался не по воле человека. Повтор после «Стоп» считается.
- Модель, которая молчит 30 секунд или отвечает дольше двух минут, прерывается.
- Расходы по месяцам печатает `PYTHONPATH=src python -m assistant.expenses` в контейнере сервиса.
- Когда лимит подняли, приложение, которое уже получило отказ, узнает об этом после перезапуска.

`mise run backend:dev`, стенд, тесты и CI всегда отвечают подставной моделью (`assistant/llm/scripted_model.py`), ключ им не нужен и на стенд не попадает.

### Бета и согласие Ассистента

До модели доходят сообщения только тех аккаунтов, которые есть в списке беты и дали действующее согласие. Проверяет это сервис на каждом запросе, поэтому изменение списка действует сразу, без нового входа.

Список меняет команда на сервере, для production – [так](docs/assistant-production.md#бета). Аккаунт в нём назван номером из sso:

```sh
# в контейнере sso
PYTHONPATH=src python -m sso.accounts --id somebody@example.com
# в контейнере Ассистента
PYTHONPATH=src python -m assistant.beta add 0b6f…
PYTHONPATH=src python -m assistant.beta remove 0b6f…
PYTHONPATH=src python -m assistant.beta list
```

Текст согласия лежит в одном месте, `consent_to` в `assistant/consent/service.py`, приложение показывает его как есть, под своими заголовками. Получателей он берёт из `ASSISTANT_CHAT_PROVIDERS` и `ASSISTANT_EMBEDDING_PROVIDERS`, тех же настроек, которые ограничивают запросы. Версия текста считается из него самого, поэтому любая правка, даже опечатки или провайдера, спрашивает всех заново.

### Проверки

`mise run hooks:install` ставит Git-хуки через Lefthook. При коммите они проверяют пробелы, форматирование и линт изменённых файлов, при `git push` — только типы (`mise run typecheck`, несколько секунд). Тесты, проверку OpenAPI и проверки на стенде выполняет CI в pull request. `main` принимает изменения только через PR с зелёными `check` и `desktop`.

```sh
mise run check               # линт, типы, тесты сервисов и клиентов, OpenAPI, конфиги CI
mise run verify              # то же, что CI: check, JS-бандл iOS и stand:smoke
mise run stand:smoke         # auth:smoke и sync:smoke на одном стенде в Docker
mise run desktop:smoke       # упакованный Steady.app с HTTP-заглушками, как в CI
mise run desktop:compare     # renderer этой ветки против прежнего: те же шаги в обоих
mise run desktop:sync-smoke  # упакованный Steady.app на стенде с PowerSync, в CI идёт ночью
mise run desktop:sync-scenario subtasks  # только названные сценарии из desktop:sync-smoke
```

`mise run desktop:smoke task-note auth` прогоняет только названные сценарии, а неизвестное имя выводит их список. В CI сценарии идут на машинах Linux частями (`--part 1/5`) в сборке для него, а нажатия macOS в тексте заменяются своими; на Mac все они проходят ночью. В CI упавший сценарий идёт второй раз: если прошёл, прогон зелёный, но с предупреждением «Нестабильный сценарий», и снимки первой попытки лежат в артефакте. Сценарии идут с «Уменьшением движения», чтобы ничего не ждать; само движение проверяет только `motion`. При падении снимки окон, консоль, лог приложения и трейс Playwright (без него `auth` и `assistant`: трейс хранит введённый пароль) остаются в `frontend/apps/desktop/test-results/smoke/<сценарий>/launch-<запуск>/`, CI прикладывает их к прогону как `desktop-smoke`.

Заглушка Ассистента в `desktop:smoke` ничего не придумывает: она отдаёт потоки из `contracts/assistant-streams/`, записанные тестами самого сервиса, и `assistant:check` падает, если сервис стал отвечать иначе. Чтобы добавить поток, назовите его в `RECORDINGS` (`backend/services/assistant/tests/test_recorded_streams.py`), выполните `mise run assistant:record` и назовите запись в сценарии через `service.answersWith('…')`. Так же записаны отказ по лимиту, `daily-limit`, и текст согласия, `access`. Те же записи читают тесты `@steady/stores`. Дни, проект и метку заглушка подставляет из запроса приложения.

`mise run desktop:compare` нужен для правок, которые не меняют поведение. Он собирает renderer ветки и коммита, от которого она отошла (`--base` задаёт другой), и проходит в обоих одни и те же шаги над задачами в памяти, без Electron и окон. Шаг совпал, если одинаковы текст, выбор, фокус, сообщения и команды к main; рядом – число перерисованных компонентов, а `--top "<шаг>"` перечисляет их. Шаги разделены на сценарии (`tasks`, `calendar`, `focus`, `search`, `account`, `noSpace`), `--flow calendar` проходит только названные, `--text` показывает, что шаг изменил на экране. Новый сценарий добавляйте в `frontend/apps/desktop/tooling/compare-renderers/steps.mjs`.

`desktop:sync-smoke` целиком идёт на GitHub каждую ночь на `main`, а для ветки его запускает `gh workflow run night-sync.yml --ref <ветка>`: около 35 минут, зато Mac свободен. Новый сценарий сначала доводят отдельно командой `desktop:sync-scenario`.

Стенд `tooling/stand.sh` поднимает PostgreSQL, sso, Focus и Ассистента с подставной моделью по HTTPS, PowerSync и аккаунты A и B, а при запуске проверяет, что роли sso, Focus и Ассистента не подключаются к чужим базам. Что проверяют сквозные проверки синхронизации, описано в [задачах аккаунта через PowerSync](docs/task-sync.md#сквозные-проверки). Тесты Focus и Ассистента поднимают временный PostgreSQL в Docker, если не задан `FOCUS_TEST_DATABASE_URL` или `ASSISTANT_TEST_DATABASE_URL` с адресом пустой тестовой базы. После изменения публичного HTTP-контракта запустите `mise run contracts:export`.

### MCP для локальных проверок

Codex читает `.codex/config.toml` из доверенного worktree. Playwright и Maestro запускаются через `mise` из текущего checkout. Для нового worktree выполните `mise trust` и `mise install`. Для Maestro локально нужны Maestro и JDK 17, а для управления устройствами — Xcode или Android SDK. После обновления конфига откройте новую сессию Codex. Подключённые серверы видны в `codex mcp list`.

## Electron на macOS

Из корня репозитория запустите backend и Electron.

```sh
mise run setup
mise run backend:dev
mise run desktop:dev
```

Команда `mise run desktop:package` создаёт `Steady.app` в `frontend/apps/desktop/release/`. Сборка подписывается сертификатом Apple Development, если он есть в Связке ключей, иначе ad-hoc; подробности в [разделе о подписи](docs/https-and-builds.md#подпись-steadyapp). Вход из приложения требует HTTPS: настройка sso, Focus и PowerSync описана в [отдельном документе](docs/https-and-builds.md).

## React Native на iOS и Android

Для iOS установите Xcode 26.4 или новее с симулятором. Для Android установите Android Studio, JDK 17, Android SDK Platform 37 и образ эмулятора API 36. Запустите нужный симулятор или эмулятор, затем выполните команды из корня репозитория.

```sh
mise run setup
mise run backend:dev
mise run mobile:ios      # или mise run mobile:android
```

Steady открывается на «Сегодня». `localhost` на симуляторе iOS и `10.0.2.2` на эмуляторе Android ведут к портам на компьютере.

| Платформа | sso | Focus |
| --- | --- | --- |
| iOS Simulator | `https://localhost:8001` | `https://localhost:8002` |
| Android Emulator | `https://10.0.2.2:8001` | `https://10.0.2.2:8002` |

При запуске Compose с другими портами задайте приложению `EXPO_PUBLIC_STEADY_SSO_ORIGIN` и `EXPO_PUBLIC_STEADY_FOCUS_ORIGIN` с соответствующими адресами. Перед сменой адресов перезапустите Metro. Expo публикует эти переменные в JS-бандле, используйте их только для адресов.

`mise run mobile:check` запускает TypeScript и Jest. `mise run mobile:bundle` собирает JS для iOS. GitHub Actions выполняет обе команды в каждом PR.

### Проверка на симуляторе и эмуляторе

`mise run mobile:smoke` прогоняет сценарии Maestro из `frontend/apps/mobile/tooling/`. Сценарии гостя на iPhone идут в релизной сборке: она быстрее, и меню разработчика не открывается поверх приложения. Android, сценарии аккаунта и `mobile:look` берут dev-сборку. Команда сама создаёт свои устройства без окон, собирает и ставит приложение, поднимает и гасит Metro. Нужны Maestro, JDK 17, Xcode и Android SDK с образом эмулятора `default`.

```sh
mise run mobile:smoke                          # все сценарии гостя на iOS и Android
mise run mobile:smoke ios guest-today          # один сценарий на одной платформе
mise run mobile:smoke ios account-new-task     # сценарий аккаунта, поднимет стенд в Docker
mise run mobile:smoke ios dark ~/shots.yaml    # тёмная тема и сценарий из любого файла
```

- Каждый сценарий получает чистое приложение, уже открытое, а в dev-сборке и подключённое к Metro. Отдельная подготовка не нужна. Сценарии гостя идут в одном запуске Maestro: перед каждым он просит у команды чистое приложение (`tooling/smoke/batch.mjs`).
- Подготовку, которую сценарий не проверяет, пишите в `<сценарий>.seed.ts` рядом с ним: он создаёт задачи, проекты и метки командами самого приложения (`writeGuestFile`), и приложение открывается уже с ними. То, что проверяет только этот сценарий, пусть делает экран.
- Сценарии идут с системным «Уменьшением движения», и Steady слушается его, как у любого пользователя. `waitForAnimationToEnd` нужен только там, где движется сама система: клавиатура или жест.
- Сценарий с тегом `themes`, например со снимками, проходит в светлой и тёмной теме за один запуск. Остальные идут в светлой; `light` или `dark` в команде задаёт тему всем.
- В латинском тексте, который сценарий набирает в листе на Android, не должно быть «rr»: dev-сборка принимает две быстрые «r» за команду перезагрузить код. В релизной сборке этой команды нет.
- Симулятор iPhone остаётся включённым, чтобы следующий прогон не ждал около минуты после его включения. Он гаснет через 10 минут без прогонов, а перед Android, стендом или упаковкой – сразу. Приложение ставится заново, тема, размер шрифта и разрешения сбрасываются перед каждым сценарием.
- Снимки и логи лежат в `frontend/apps/mobile/test-results/smoke/<платформа>/guest/<время>/<сценарий>/`, у сценария аккаунта – в `<платформа>/<сценарий>/`. При падении команда выводит этот путь и завершается с ненулевым кодом.
- Нативная часть собирается, только если для текущего Expo Fingerprint ещё нет сборки. Сборки общие для всех worktree и лежат в `~/Library/Caches/steady-mobile-smoke/`. Сборка заново генерирует `ios/` или `android/` в текущем worktree.
- Прогоны из нескольких worktree не мешают друг другу: у каждого своё устройство и свой порт Metro, а запускаются они по очереди. Очередь общая для всех тяжёлых проверок: упаковки Steady.app, смоуков и стенда (`tooling/one-at-a-time.sh`).
- Сценарий с тегом `sso` получает вместо сервера заглушку `tooling/smoke/sso-stub.mjs` с кодом `246810` и работает на обеих платформах, в том числе в CI. Docker не нужен, синхронизации в ней нет. Страницу Google она тоже показывает сама, в системном браузере устройства: `parts/google-opens.yaml`. Сбои, чужой Google и закрытую сессию задаёт `assistant.js`, там же `endApp` завершает процесс Steady, как это делает система: `killApp` из Maestro на Android его не завершает (#423).
- Сценарий с тегом `assistant` получает ту же заглушку, Ассистента, который отдаёт потоки из `contracts/assistant-streams`, и два готовых аккаунта: `EMAIL` (номер в `ACCOUNT`) и `OTHER_EMAIL` с паролем `PASSWORD`. Входит он через `parts/assistant-sign-in.yaml`. Что ответит Ассистент, говорит `assistant.js`: `DO` – функция из `frontend/tooling/assistant-fixture.mjs`, например `answersWith`, `writeOn` или `hasChat`, `WITH` – её аргументы в JSON. Ответ функции лежит в `output.assistant`. Задачи аккаунта создаёт `<сценарий>.seed.ts` через `writeAccountFile`. Новому сценарию нужны только его запись и YAML.
- Сценарии с тегом `account` пока запускаются только на iOS: порты стенда не проброшены на эмулятор. Сертификату стенда Android может доверять так же, как сертификату заглушки (`trust` в `tooling/smoke/android.mjs`). Такой сценарий получает стенд `tooling/stand.sh` и новый аккаунт в `EMAIL` и `PASSWORD`. Если рядом лежит SQL-файл с тем же именем, его запрос после сценария должен вернуть `t` в базе Focus.

#### Правка вёрстки на открытом экране

`mise run mobile:look` проходит сценарий, оставляет приложение открытым и показывает в нём каждую правку кода. Новый снимок занимает секунды вместо целого прогона.

```sh
mise run mobile:look ios guest-projects project-picker  # до этого снимка; без него – до конца сценария
mise run mobile:shot                                    # из другого терминала: снимок и путь к нему
mise run mobile:shot dark accessibility-large           # тема и размер шрифта остаются до смены
mise run mobile:shot stop                               # закрыть
```

- Запускайте `mobile:look` в фоне и снимайте после строки «экран открыт». Остановиться можно на любом `takeScreenshot` сценария.
- `mobile:shot` ждёт, пока правка дойдёт до приложения, и пишет, сколько их было с прошлого снимка. Ошибку сборки он выводит текстом.
- С темой `mobile:shot` переключает её на открытом экране и ждёт, пока два снимка подряд не совпадут. На Android переключение оставляет светлой панель навигации.
- Размер шрифта на iPhone – имя из `xcrun simctl help ui`, на Android – множитель, например `2`.
- Открытый экран занимает очередь тяжёлых проверок. Без снимков он закрывается через 10 минут; закончили раньше – `mobile:shot stop`.
- Это инструмент для правки, а не проверка: в конце прогоните сценарий целиком.

### Полный прогон в CI

GitHub Actions прогоняет все сценарии гостя в релизной сборке (`.github/workflows/phone.yml`), ночью в светлой теме, при ручном запуске сценарии с тегом `themes` – в обеих. Ни pull request, ни слияние их не запускают: сценарии своей фичи каждый прогоняет на Mac командой `mobile:smoke`, а полный прогон идёт ночью на `main`, если с прошлого зелёного менялся код телефонов.

| Платформа | Когда | Устройство |
| --- | --- | --- |
| Android | Каждую ночь | Эмулятор Android 15 (API 35), Linux с KVM |
| iPhone | Только вручную: свободного раннера macOS обычно нет. Полный прогон – `mobile:smoke ios` на Mac перед выпуском | Симулятор последней iOS из Xcode раннера |

- Вручную, только чтобы разобрать ошибку, которая есть лишь в CI: `gh workflow run phone.yml -f platform=android --ref main` (`ios`, `both`); другая ветка в `--ref` проверит её, а `-f flows="guest-note guest-today"` прогонит только названные сценарии. `-f flows="light guest-labels"` прогонит их в одной теме; без темы сценарии с тегом `themes` идут в обеих.
- Если прогон в `main` упал, workflow открывает issue «Падает прогон телефона в CI» со ссылкой на него и закрывает её после зелёного. Снимки и логи любого прогона лежат в его артефакте `phone-<платформа>`.
- Нативная часть берётся из кэша, пока не изменился Expo Fingerprint, и в неё вкладывается свежий JavaScript (`@expo/repack-app`). Шаги прогона выполняет `frontend/apps/mobile/tooling/release-smoke.mjs`.
- Перед `inputText` в сценарии ставьте `waitForAnimationToEnd`: на медленном эмуляторе текст, введённый во время появления формы, теряется.
- Android изредка теряет текст Maestro и без анимации: в `device-logcat.txt` сценария тогда есть `commitText on inactive InputConnection`. Упавший сценарий с этой строкой прогон запускает ещё раз и предупреждает об этом; снимки и логи второй попытки лежат в `flows-again`.
- Android 17 в CI не подходит: без видеокарты графический драйвер его эмулятора роняет систему. На нём сценарии проверяет `mobile:smoke`.

Мобильный workspace использует React 19.3.0 из матрицы совместимости Expo SDK 58. Release-сборки для симулятора, iPhone и Android описаны в [отдельном документе](docs/https-and-builds.md#готовая-мобильная-сборка).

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

## Материалы для разработки

- Продуктовые правила, порядок чтения спецификаций и границы дизайна. [Доменная документация](docs/agents/domain.md)
- Архитектурные решения по клиентам, HTTP-контрактам и локальной синхронизации. [ADR](docs/adr/) · [OpenAPI](docs/adr/0005-openapi-client-contracts.md) · [Синхронизация MVP](docs/adr/0013-powersync-and-live-views.md)
- Владелец состояния, импорты renderer и примеры клиентских сценариев. [Руководство frontend](docs/agents/frontend/README.md)
- Синхронизация задач, состояния доставки и сквозные проверки. [Задачи аккаунта через PowerSync](docs/task-sync.md)
- Функции модели, Предложения и как добавить функцию. [Функции и Предложения Ассистента](docs/assistant.md)
- Ассистент на Railway: выключить для всех, сменить ключ и модель, пустить в бету. [Ассистент в production](docs/assistant-production.md)
- Вход по HTTPS и Release-сборки клиентов. [HTTPS и сборки](docs/https-and-builds.md)

Сравнения и технические пробы собраны в [исследованиях](docs/research/). Ранние варианты и сведения о прежнем Swift-клиенте, включая формат его локальных данных, доступны в [архиве исследований](docs/research/archive/), [архиве спецификаций](docs/specs/archive/2026-11-14-issue-2-local-tasks.md) и [SQL-фикстуре v13 в истории Git](https://github.com/aokzhl/steady/blob/2070c69eb0338eefd65931cf60bebf48e59defb8/apps/focus/macos/Tests/SteadyCoreTests/Fixtures/workspace-v13.sql).
