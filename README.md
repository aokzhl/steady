# Steady

Steady объединяет задачи, календарь, фокус и отчёты. Первый клиент — Electron для macOS, следующий этап — React Native. [Требования MVP](docs/MVP.md) · [Архитектура клиентов](docs/adr/0011-electron-react-native.md) · [Утверждённый дизайн macOS](docs/design/steady-current-design.md)

## Где работать

| Задача | Каталог |
| --- | --- |
| Приложения Electron, React Native и веб | `frontend/apps/desktop/`, `frontend/apps/mobile/`, `frontend/apps/web/` |
| Общие клиентские библиотеки и UI | `frontend/packages/` |
| Аккаунт и вход, задачи и фокус | `backend/services/sso/`, `backend/services/focus/` |
| Изменение API сразу в сервисе и клиенте | Корень репозитория. Экспортированные схемы OpenAPI размещаются в `contracts/`. |

Рабочая папка сессии Codex определяет набор проектных скиллов. Из корня используйте `codex -C frontend/apps/desktop` для Electron, `codex -C frontend/apps/mobile` для React Native и `codex -C backend` для FastAPI и PostgreSQL. Для сквозной задачи откройте корень. [Структура монорепозитория](docs/adr/0004-polyglot-monorepo.md)

Чтобы восстановить установленные через CLI скиллы одной области, запустите `npx skills@1.8.1 install --frozen-lockfile -a codex` из каталога с её `skills-lock.json`, например из `backend/`.

## Локальный запуск sso и веб-клиента

Понадобятся mise и запущенный Docker с Compose v2. Из корня чистого клона:

```sh
mise trust
mise install
mise run setup
mise run sso:dev
mise run web:dev
```

Откройте веб-клиент на `http://127.0.0.1:5173`. Статус sso автоматически обновляется по ответу `GET http://127.0.0.1:8001/health/ready`. Vite проксирует запрос к локальному sso. Для другого порта задайте `STEADY_SSO_PORT` при запуске Compose и `STEADY_SSO_ORIGIN` при запуске Vite.

Веб-интерфейс использует Tailwind CSS v4 и shadcn/ui. Конфигурация компонентов находится в `frontend/apps/web/components.json`, токены темы — в основном CSS-файле веб-клиента.

Compose поднимает PostgreSQL с отдельной базой и ролью sso. Контейнер sso применяет миграции Alembic перед запуском. Изменения в исходниках сервиса подхватываются автоматически. `mise run sso:down` останавливает окружение и сохраняет том базы. Порт API опубликован только на loopback.

### Проверки

```sh
mise run check
mise exec -- pnpm --dir frontend/apps/web exec playwright install chromium
mise run web:smoke
```

CI запускает `check` и `web:smoke`. После изменения публичного HTTP-контракта запустите `mise run contracts:export`, чтобы проверка OpenAPI прошла. Отчёт Python сохраняется в `backend/services/sso/coverage.xml`, отчёт Vitest — в `frontend/apps/web/coverage/`.

`web:smoke` собирает веб и запускает Playwright с временным Compose-проектом. Сценарий проверяет переходы «доступен → недоступен → доступен» при остановке и запуске PostgreSQL. Chromium в CI устанавливается вместе с системными зависимостями. Если порт 4173 занят, задайте `STEADY_WEB_SMOKE_PORT`.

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
