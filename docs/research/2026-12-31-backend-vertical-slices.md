# Вертикальные срезы в сервисах на Python и место таблиц

Как делить сервис на FastAPI, SQLAlchemy 2, Alembic и PostgreSQL на срезы и где держать таблицы: у владельца или в общем месте. В конце – предложение для sso, Focus и Ассистента. Источники и код прочитаны 31 декабря 2026 года, ссылки на репозитории ведут на прочитанный коммит. Это исследование, а не решение: правила внутри сервиса задаёт [ADR-0004](../adr/0004-polyglot-monorepo.md).

## Вывод

1. **«Срез» у авторов – две разные вещи.** У Джимми Богарда это один запрос. У Камиля Гжибека и Саймона Брауна единица крупнее: модуль или компонент со своими данными. Гжибек соединяет их: срезы лежат внутри модуля. Данными владеет модуль, а не отдельный запрос.
2. **Автор вертикальных срезов таблицы по срезам не раскладывает.** В его примере все модели лежат в общих `Models/` и `SchoolContext`, а срез одной сущности меняет таблицу другой. Правило «у каждого своя таблица» пришло из модульного монолита, а не из вертикальных срезов.
3. **Проекты на Python расходятся.** Dispatch, Warehouse (PyPI) и fastapi-best-practices держат модели в пакете функции, Polar и шаблон FastAPI – в одном месте. Ни один из них не запрещает читать чужую таблицу. Место файла и право писать в таблицу – разные вопросы.
4. **Для границы важнее правило, чем папка:** запросы к таблице пишет только её владелец, остальные зовут его функцию. Определения таблиц я бы положил рядом с владельцем, с одним общим `MetaData`.
5. **Общая транзакция между срезами – место главного спора.** Гжибек и Милан Йованович её не советуют. В sso и у Ассистента она нужна для безопасности, и её стоит оставить: вызывать функцию владельца и передавать ей соединение.
6. **Проверка импортов не видит SQL в строках.** В Focus весь SQL такой, поэтому import-linter не заметит там ни одного обращения к чужой таблице.
7. **Нашим сервисам нужно мало срезов:** sso – два с таблицами, Focus – три или четыре, Ассистенту – четыре. Настоящих обращений к чужим таблицам немного, они [перечислены ниже](#применение-к-нашим-сервисам).

## 1. Что такое срез и какого он размера

| Автор | Единица | Слои, репозитории, общий код |
| --- | --- | --- |
| Богард, [Vertical Slice Architecture](https://www.jimmybogard.com/vertical-slice-architecture/) (2018) | Один запрос: «I treat each request as a distinct use case», «built around distinct requests» | Общие слои не нужны: «we don't need any kind of "shared" layer abstractions like repositories, services, controllers». Общей логики между срезами – минимум. Каждый срез сам решает, как выполнить запрос |
| Браун, [Package by component](https://simonbrown.je/modular-monolith/) и [запись 2015 года](https://web.archive.org/web/20201130073514/http://www.codingthearchitecture.com/2015/03/08/package_by_component_and_architecturally_aligned_testing.html) | Крупный компонент: «business and data access logic related to a specific thing (e.g. domain concept, bounded context, etc)» | Слои остаются внутри. Доступ к данным скрыт, другим доступен только публичный интерфейс. Интерфейс пользователя и HTTP – снаружи компонента |
| Мартин, [Screaming Architecture](https://blog.cleancoder.com/uncle-bob/2011/09/30/Screaming-Architecture.html) (2011) | Варианты использования. О размере пакета не говорит | Верхний уровень папок рассказывает о системе, а не о фреймворке. База и веб – детали. О владении таблицами в статье ничего нет |
| Гжибек, [A Primer](https://www.kamilgrzybek.com/blog/posts/modular-monolith-primer) и [README](https://github.com/kgrzybek/modular-monolith-with-ddd/blob/91c8ef24b4cb6ef558c95d8267fa07d68c7059f8/README.md#31-high-level-view) | Бизнес-модуль, внутри него срезы: «This kind of design is called "Vertical Slices" and we group these slices in the module» | Слои решаются для каждого варианта использования: «the application of layers should not be a global decision for a given module» ([Domain-Centric Design](https://www.kamilgrzybek.com/blog/posts/modular-monolith-domain-centric-design)) |
| Йованович, [срезы внутри модуля](https://milanjovanovic.tech/blog/where-vertical-slices-fit-inside-the-modular-monolith-architecture) | Модуль владеет данными, срез – одна функция внутри него | Сущности – в общем `Domain`, помощники одного ресурса – в `Features/Orders/Shared` ([статья об общей логике](https://milanjovanovic.tech/blog/vertical-slice-architecture-where-does-the-shared-logic-live)) |

**Где авторы расходятся**

- **Браун против «пакета на функцию».** И слои, и пакеты по функциям он называет неоптимальными («Both, in my opinion, are suboptimal»). Его вопрос: что будет, когда функции C понадобятся данные A и B? Если открыть их внутренности, снова получится ком. Это мнение одного автора.
- **Богард против репозиториев, Polar – за.** Polar требует: «ALL database queries MUST be in repository files» ([AGENTS.md](https://github.com/polarsource/polar/blob/756636d96b0718c6dcce8704c0d60d9d92a0d91e/server/AGENTS.md)).
- **Фаулер** советует не выбор, а порядок: слои годятся для малого, потом верхний уровень делится на «domain oriented modules which are internally layered» ([PresentationDomainDataLayering](https://martinfowler.com/bliki/PresentationDomainDataLayering.html)).

**Богард позже говорит и о модулях.** В [слайдах «Modularizing the Monolith»](https://github.com/jbogard/presentations/tree/3514edf0a4fe904a19ad405da7989bdcb5c59334/ModularizingTheMonolith) модуль должен «contain all logic and data to produce desired functionality», а срезы собираются в модули («Grouping Slices into Modules»). Там же: «Your boundaries will be wrong! (Plan accordingly)». Это тезисы на слайдах, речи докладчика в файле нет.

## 2. Как проводить границы

**Признаки, что код относится к одному срезу**

- **Меняется вместе.** Богард: «couple along the axis of change». Фаулер и Льюис: «You want to keep things that change at the same time in the same module» ([Microservices](https://martinfowler.com/articles/microservices.html)). Shopify называет это Change Locality и меряет по pull request ([State of Shopify's Monolith](https://shopify.engineering/shopify-monolith)).
- **Один язык и одна модель.** Граница ограниченного контекста там, где меняется смысл слов, поэтому главный признак – люди: «Usually the dominant one is human culture» ([BoundedContext](https://martinfowler.com/bliki/BoundedContext.html)). Эванс добавляет команду, части приложения, код и схемы базы ([DDD Reference](https://domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf), с. 2).
- **Бизнес-возможность.** Гжибек разделил пример на четыре модуля по ограниченным контекстам и назвал это трудным в начале, но выгодным для самостоятельности ([ADR 4](https://github.com/kgrzybek/modular-monolith-with-ddd/blob/91c8ef24b4cb6ef558c95d8267fa07d68c7059f8/docs/architecture-decision-log/0004-divide-the-system-into-4-modules.md)).
- **Нужна одна транзакция.** Йованович проверяет её первой ([When to Merge Two Modules](https://milanjovanovic.tech/blog/where-to-draw-module-boundaries)).

**Признаки, что граница неверна или срезы слишком мелкие**

- Два модуля постоянно меняются вместе – «that's a sign that they should be merged» ([Microservices](https://martinfowler.com/articles/microservices.html)).
- Частые вызовы многих методов друг друга: границы, возможно, неверны, модули стоит объединить ([Гжибек](https://www.kamilgrzybek.com/blog/posts/modular-monolith-primer)).
- Большинству операций нужна общая транзакция или свежие данные соседа ([Йованович](https://milanjovanovic.tech/blog/where-to-draw-module-boundaries)).
- Круговые зависимости. У Shopify каждый компонент зависел больше чем от половины остальных, и публичные интерфейсы оказались лишней прослойкой ([Shopify](https://shopify.engineering/shopify-monolith)).

**Против привычного мнения.** Shopify предупреждает о двух ловушках:

- Группировать код вокруг одних и тех же таблиц хуже, чем вокруг задачи: «it makes more sense to focus on functional cohesion» ([там же](https://shopify.engineering/shopify-monolith)). Значит, «одна таблица – один срез» не годится как способ искать границы.
- Имя обманывает. Модель с признаком мошенничества лежала в «billing» из-за названия, хотя нужна каждому запросу ([A Packwerk Retrospective](https://shopify.engineering/a-packwerk-retrospective)). Проверку приватности из Packwerk 3.0 убрали: люди занялись видом API вместо зависимостей.

## 3. Кому принадлежат таблицы

Речь об одной базе и одном развёртывании.

| Вопрос | Гжибек | Йованович | Богард, пример Contoso | Проекты на Python |
| --- | --- | --- | --- | --- |
| Своя таблица | Да, своя схема; «shared data is not allowed» | Да; начинать со схемы на модуль | Нет, все модели общие | По папке – у части проектов |
| Читать чужую | Только через интерфейс. Для отчётов – представления в отдельной схеме | Через публичный API | Да, напрямую | Да, обычное дело |
| JOIN с чужой | Нет | Нет: «Joins are only allowed between tables of the same module» | Да, через связи моделей | Да |
| Внешний ключ | Нет: «no constrains between tables from separate modules» | Можно: удалить его при выделении модуля «is not a problem» | Да | Да: Dispatch, Polar, Warehouse |
| Одна транзакция | Нет: «not possible nor desirable» | Можно, но связывает модули; если нужна почти всегда – объединить | Да, одна на запрос | Да: у Polar и Warehouse одна на запрос |

Источники: Гжибек – [README, 3.1 и 3.7](https://github.com/kgrzybek/modular-monolith-with-ddd/blob/91c8ef24b4cb6ef558c95d8267fa07d68c7059f8/README.md#37-modules-integration), [Integration Styles](https://www.kamilgrzybek.com/blog/posts/modular-monolith-integration-styles), [Domain-Centric Design](https://www.kamilgrzybek.com/blog/posts/modular-monolith-domain-centric-design). Йованович – [Data Isolation](https://milanjovanovic.tech/blog/modular-monolith-data-isolation), [When to Merge Two Modules](https://milanjovanovic.tech/blog/where-to-draw-module-boundaries).

**Код совпадает со словами**

- **Гжибек.** Я искал в модулях и в структуре базы `FROM`, `JOIN`, `INTO`, `UPDATE` и `REFERENCES` с именем схемы: 136 обращений, все к своей схеме. Поиск шёл по шаблону и мог что-то пропустить.
- **Богард.** Семь таблиц описаны в одном [`Data/SchoolContext.cs`](https://github.com/jbogard/ContosoUniversityDotNetCore-Pages/blob/abb4c08bd4fbc14fc2ea6c56b31c3381d83ea9ab/ContosoUniversity/Data/SchoolContext.cs). Срез [`Pages/Instructors/Delete`](https://github.com/jbogard/ContosoUniversityDotNetCore-Pages/blob/abb4c08bd4fbc14fc2ea6c56b31c3381d83ea9ab/ContosoUniversity/Pages/Instructors/Delete.cshtml.cs#L105) обращается к `Departments`, [`Instructors/CreateEdit`](https://github.com/jbogard/ContosoUniversityDotNetCore-Pages/blob/abb4c08bd4fbc14fc2ea6c56b31c3381d83ea9ab/ContosoUniversity/Pages/Instructors/CreateEdit.cshtml.cs#L138) читает `Courses`. Это учебный пример, а не большая система.

**Оговорки самих авторов**

- Гжибек не требует этого всегда. Для очень простой системы – «choose simplicity and use Shared Database Data style». Прямой вызов подходит, когда нужна строгая согласованность ([Integration Styles](https://www.kamilgrzybek.com/blog/posts/modular-monolith-integration-styles)).
- Но и при прямом вызове он против общей транзакции. Вызов функции владельца **внутри** своей транзакции – отступление от его правила.
- Эванс проводит границу транзакции по агрегату: внутри правила соблюдаются сразу, между агрегатами – «handle updates asynchronously» ([DDD Reference](https://domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf), с. 16).

## 4. Что делают настоящие проекты

| Проект | Верхний уровень | Таблицы | Общее | Репозиторий |
| --- | --- | --- | --- | --- |
| [fastapi-best-practices](https://github.com/zhanymkanov/fastapi-best-practices/tree/5e00aa6095521f0d00e4eec2ef0afa44cd566af4) | По доменам: `src/auth`, `src/posts` | `src/posts/models.py` | `src/models.py`, `src/database.py`, `src/config.py` | Нет, `service.py` |
| [Netflix/dispatch](https://github.com/Netflix/dispatch/tree/dd2837e82a0bf5565b1b4b4b91ea30b7262d4061/src/dispatch) | По функциям: `incident`, `case`, `tag` | `src/dispatch/incident/models.py`, вместе со схемами Pydantic | `src/dispatch/models.py`, `src/dispatch/database/core.py` | Нет, `service.py` |
| [Polar](https://github.com/polarsource/polar/tree/756636d96b0718c6dcce8704c0d60d9d92a0d91e/server/polar) | По функциям: `order`, `customer` | **Все в `polar/models/`**: `polar/models/order.py` | `polar/kit`: `db`, `repository`, `pagination` | Да, `polar/order/repository.py` |
| [Шаблон FastAPI](https://github.com/fastapi/full-stack-fastapi-template/tree/72214c573fb2cdf3d234382ca0a0890c00b8234c/backend/app) | По видам файлов: `api/routes`, `crud.py` | Один `app/models.py` на 126 строк | `app/core`: `config.py`, `db.py`, `security.py` | Нет: `crud.py` и запросы в обработчиках |
| [Warehouse, PyPI](https://github.com/pypi/warehouse/tree/7dc151045aed016c70239bed93aee5b565e17406/warehouse) (Pyramid) | По функциям: `packaging`, `accounts`, `organizations` | `warehouse/packaging/models.py` | `warehouse/db.py`, `warehouse/utils` | Нет, `services.py` |

**Как функции обращаются друг к другу**

- **Dispatch** импортирует чужие модели и сервисы напрямую: [`incident/models.py`](https://github.com/Netflix/dispatch/blob/dd2837e82a0bf5565b1b4b4b91ea30b7262d4061/src/dispatch/incident/models.py) берёт модели `participant`, `tag`, `ticket`, а `signal/service.py` читает `Case`. По моему подсчёту, таких импортов между пакетами 782, внутри пакета – 75.
- **Polar.** `order/service.py` импортирует репозитории `customer`, `product`, `subscription`. Репозитории чужих модулей импортируются 387 раз, своего – 131. При этом есть полезный приём: `authz` отдаёт готовый подзапрос [`select_accessible_org_ids`](https://github.com/polarsource/polar/blob/756636d96b0718c6dcce8704c0d60d9d92a0d91e/server/polar/authz/repository.py#L77), и писать это условие самому запрещает линтер.
- **Warehouse.** Внешние ключи и связи идут через границы: `organizations/models.py` ссылается на `users.id` и `projects.id`.
- **fastapi-best-practices** советует импортировать чужой модуль с явным именем. Его пример `src.posts.service` делает JOIN `posts` с `profiles`, причём таблицы там взяты из `src.database`, а не из `models.py` доменов.

**Что из этого следует**

- Модели в пакете функции сами по себе границы не дают.
- Автор fastapi-best-practices пишет, что раскладка по видам файлов «works well for microservices or smaller projects», а домены понадобились большому монолиту. Наши сервисы – скорее первый случай.
- Dispatch, образец для этой структуры, закрыт: репозиторий объявлен архивным с 1 сентября 2025 года ([README](https://github.com/Netflix/dispatch/blob/dd2837e82a0bf5565b1b4b4b91ea30b7262d4061/README.md)).

## 5. SQLAlchemy и Alembic

**Один `MetaData` на приложение.** Учебник SQLAlchemy называет это самым частым случаем: переменная «in a single place in an application, often in a "models" or "dbschema" type of package». Несколько коллекций разрешены, но для связанных таблиц одна «much more straightforward» ([Working with Database Metadata](https://docs.sqlalchemy.org/en/20/tutorial/metadata.html)). Речь об объекте `MetaData`. Сами таблицы можно разложить: строковый внешний ключ находит цель при первом обращении, «so that table objects can be easily spread across multiple modules and defined in any order» ([Defining Foreign Keys](https://docs.sqlalchemy.org/en/20/core/constraints.html)). Для Core `Table` и для ORM правило одно.

**Связи ORM** тоже ищут класс по имени, а при совпадении имён принимают путь модуля ([Late-Evaluation of Relationship Arguments](https://docs.sqlalchemy.org/en/20/orm/basic_relationships.html#late-evaluation-of-relationship-arguments)).

**Регистрация для Alembic.** `env.py` должен загрузить `MetaData` с таблицами и передать его в `target_metadata`, можно и список ([Auto Generating Migrations](https://alembic.sqlalchemy.org/en/latest/autogenerate.html)). Таблица попадает в `MetaData`, только когда её модуль импортирован. Проекты решают это так:

- Polar собирает все модели в `polar/models/__init__.py`, `env.py` импортирует этот пакет;
- Dispatch перечисляет их в [`dispatch/__init__.py`](https://github.com/Netflix/dispatch/blob/dd2837e82a0bf5565b1b4b4b91ea30b7262d4061/src/dispatch/__init__.py) внутри `try … except Exception`, который только печатает ошибку: опечатка в модели может тихо убрать таблицу из сравнения;
- Warehouse при запуске обходит весь пакет (`config.scan`).

**Проверено опытом** на SQLAlchemy 2.0.59 и Alembic 1.20.1, это версии из наших `uv.lock`:

| Что забыли | Что происходит |
| --- | --- |
| Импортировать модуль, на который ссылается `ForeignKey("users.id")` | Импорт и простой `SELECT` работают. `create_all` падает с `NoReferencedTableError` |
| Импортировать класс из `relationship("User")` | `InvalidRequestError` при настройке мапперов |
| Импортировать модуль с таблицей в `env.py` | Автогенерация предлагает **удалить** эту таблицу |
| Держать таблицы в двух `MetaData` | Строковый ключ между ними не находится, ключ через объект `Column` работает |

Вывод: нужен один явный модуль, который импортирует все таблицы, и тест `alembic check`. В sso такой тест есть (`backend/services/sso/tests/conftest.py:110`), у Ассистента и Focus я его не нашёл.

## 6. Что класть в core

- **Эванс, Shared Kernel** – часть модели, код и схема базы, которые команды договорились делить: «Keep this kernel small». Менять их нельзя «without consultation with the other team» ([DDD Reference](https://domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf), с. 31).
- **Йованович:** технический код делить можно, бизнес-правила в `Common` – нельзя. Выносить на третьем повторе. Одинаковые ответы двух запросов не объединять ([статья](https://milanjovanovic.tech/blog/vertical-slice-architecture-where-does-the-shared-logic-live)). Мнение одного автора.
- **Гжибек** держит в `BuildingBlocks` только общие механизмы: outbox, шину событий, базовые классы ([код](https://github.com/kgrzybek/modular-monolith-with-ddd/tree/91c8ef24b4cb6ef558c95d8267fa07d68c7059f8/src/BuildingBlocks)). Polar так же держит в `kit` пагинацию, деньги, базу.
- **Shopify:** основание графа не должно зависеть ни от чего. Даже его отделение заняло много месяцев ([ретроспектива](https://shopify.engineering/a-packwerk-retrospective)).

Проверка для `core`: он не импортирует ни одного среза и не знает слов продукта.

## 7. Как проверять границы

**[import-linter](https://github.com/seddonym/import-linter/tree/a426846de1bcbede5125f319277cbc6bbebb9c8c/docs/contract_types)** – версия 2.18 от 17 декабря 2026 года, Python 3.11 и новее. Шесть видов договоров:

| Договор | Что запрещает | Нам |
| --- | --- | --- |
| `layers` | Импорт снизу вверх, в том числе через посредников. Соседи одного слоя: `\|` – независимы, `:` – могут импортировать друг друга | Главный |
| `independence` | Любой импорт между модулями, даже косвенный | Слишком строг: чат по делу зовёт расходы и согласие |
| `forbidden` | Одному набору импортировать другой | Для `core` |
| `protected` | Прямой импорт модуля всем, кроме списка | Для таблиц: `assistant.chat.tables` видит только `assistant.chat` |
| `private_modules` (с 2.17) | Импорт модулей с `_` извне их пакета | Вместо `protected`, если назвать файл `_tables.py` |
| `acyclic_siblings` | Круги между соседними пакетами | Самый дешёвый первый шаг |

В 2.18 `ignore_imports` переименован в `ignored_imports`, старое имя ещё работает ([заметки о версиях](https://github.com/seddonym/import-linter/blob/a426846de1bcbede5125f319277cbc6bbebb9c8c/docs/release_notes.md)).

**[tach](https://github.com/tach-org/tach)** жив: проект переехал в `tach-org`, последняя версия 0.35.3 вышла 6 октября 2026 года ([PyPI](https://pypi.org/project/tach/)). Умеет список зависимостей, слои и публичный интерфейс модуля. Для трёх маленьких сервисов хватит import-linter.

**Чего не видят оба.** Они разбирают импорты. Йованович прямо пишет о своём инструменте: тест архитектуры «won't catch a join with one of the catalog tables», потому что запрос – строка. Поймает только отдельная роль PostgreSQL на модуль ([статья](https://milanjovanovic.tech/blog/where-to-draw-module-boundaries)). Строковый `ForeignKey("replies.key")` тоже не импорт.

## Применение к нашим сервисам

### Общее правило, которое я предлагаю

1. Владелец таблицы – срез. Запросы к ней пишет только он.
2. Определение таблицы лежит у владельца, `MetaData` – в `core`. Модуль сервиса `tables.py` только импортирует все определения, его берёт `migrations/env.py`.
3. Другому срезу владелец даёт функцию. Она принимает соединение, поэтому может работать в чужой транзакции. Начинает и завершает транзакцию тот, кто принял запрос.
4. Если нужен JOIN или `IN (SELECT …)`, владелец отдаёт готовый подзапрос, как `select_accessible_org_ids` в Polar.
5. Внешний ключ между срезами одной базы остаётся.
6. Отдельные схемы и роли PostgreSQL не заводить: сервис уже владеет отдельной базой ([ADR-0002](../adr/0002-microservices-and-product-data.md)), а в Focus публикация PowerSync и её права привязаны к таблицам.

Пункты 3 и 5 расходятся с Гжибеком. Пункт 3 допускает Йованович, но считает его связью между модулями. Миграции остаются общими для базы, как решено в ADR-0004.

Сейчас кругов между отдельными файлами нет ни в одном сервисе: я проверил договором `acyclic_siblings`. Круги появятся, если просто разложить файлы по папкам, поэтому ниже названы импорты, которые придётся перенести.

### sso

Слои сверху вниз: `registration` → `sessions` → `accounts` → `core`.

| Срез | Файлы | Таблицы |
| --- | --- | --- |
| `accounts` | `accounts.py`, `email_codes.py` | `accounts`, `registrations`, `email_codes` |
| `sessions` | `sessions.py`, `exchanged_tokens.py` | `device_sessions`, `spent_refresh_tokens` |
| `registration` | `registration.py`, `letters.py` | Своих нет: HTTP-операции поверх двух других |
| `core` | `database.py`, `hashing.py`, `mail.py` | – |

`registrations` и `email_codes` отданы `accounts`, потому что вход читает незавершённую регистрацию (`accounts.py:54`), а команда создания аккаунта чистит обе таблицы (`accounts.py:113-114`). Такой порядок файлов уже соблюдается, переносить импорты не нужно.

| Где (`backend/services/sso/src/sso/`) | Чужая таблица | Что сделать |
| --- | --- | --- |
| `registration.py:120` | читает `accounts` | Функция `accounts.is_confirmed` |
| `registration.py:128-137`, `206-210`, `372` | удаляет и пишет `registrations` | Функции `accounts`: забыть старые, записать, забыть одну |
| `registration.py:156-161`, `225-227` | пишет `email_codes`: дополняет строку, отмечает недоставку | Функции `email_codes`. Остальная работа с кодами там уже есть |
| `registration.py:359-368` | читает с блокировкой и меняет `accounts` | Перенести `own_account` в `accounts` без строки 371 |
| `registration.py:371` | удаляет `device_sessions` | `sessions.close_all(db, account_id)`, **в той же транзакции** |
| `sessions.py:174-178` | читает `accounts.password_hash` с `FOR SHARE` | Функция `accounts`: «пароль ещё тот же», с той же блокировкой |
| `sessions.py:242` | читает `accounts` | Функция `accounts.get` |
| `models.py:30-32` | внешний ключ `device_sessions` → `accounts` | Оставить |

**Главное место – сброс пароля.** По Гжибеку сессии закрывались бы позже, через событие. Тогда украденная сессия жила бы ещё какое-то время. Нынешний код закрывает её вместе со сменой пароля, а блокировка аккаунта не даёт входу со старым паролем проскочить следом (`registration.py:369-371`, `sessions.py:173`). Менять это ради чистоты срезов нельзя.

**Не уверен, что sso вообще стоит делить на пакеты.** В сервисе 12 файлов и 5 таблиц, порядок зависимостей уже верный. Можно оставить файлы как есть и только перенести запросы к владельцам.

### Focus

По Богарду здесь один срез: изменения принимает единственный `POST /task-changes`. По данным видны четыре части.

| Срез | Файлы | Таблицы |
| --- | --- | --- |
| `sync` | `tasks.py` и описания `Column`, `Group`, `SyncedTable` из `task_tables.py` | `task_operations` |
| `tasks` | остальное из `task_tables.py`, `recurrence.py`, `pomodoro_plan.py` | `projects`, `tasks`, `task_occurrences`, `labels`, `task_labels` |
| `time_results` | `time_results.py` и своё описание таблицы | `time_tool_results` |
| `assistant_feed` | `unsent_texts.py` | `unsent_texts`, `text_indexes`, последовательность `text_changes` |
| один файл | описание профиля | `profiles` |

- **Проекты и метки от задач не отделять.** Их связывают внешние ключи, проверки ссылок и одна транзакция.
- **Профиль** – семь строк описания, пакет для него слишком мелок.
- **`sync` – механизм, а не срез продукта.** Он пишет во все таблицы по описанию (`tasks.py:203`, `243`, `297`, `350`, `372`), владельцем остаётся тот, чьё описание. Реестр уже приходит параметром (`tasks.py:396`, `app.py:33`), поэтому собрать его из срезов может `app.py`. Порядок таблиц надо сохранить: из него строится объединение в OpenAPI.

| Где (`backend/services/focus/src/focus/`) | Что пересекает границу | Что сделать |
| --- | --- | --- |
| `unsent_texts.py:59` | читает подзадачи из `tasks` | Функция `tasks` |
| `unsent_texts.py:80` | читает `tasks` внутри `INSERT … SELECT` | Подзапрос от `tasks` |
| `unsent_texts.py:184-185` | читает все задачи аккаунта | Подзапрос от `tasks` |
| `unsent_texts.py:205-206` | JOIN с `tasks` ради названия, заметки и удалённого родителя | Функция `tasks`: тексты по номерам |
| `unsent_texts.py:31`, `46-54` | знает имена полей `tasks` | Держать рядом с описанием `tasks` |
| `tasks.py:26`, `440`, `443`, `446` | движок сам зовёт очередь текстов | Передавать из `app.py`, как реестр |
| `task_tables.py:405-406` и `tasks.py:203` | результат времени проверяет задачу и выполнение по чужим таблицам | Оставить: проверку делает движок по описанию. Внешнего ключа нет намеренно (`0014_time_tool_results.py`) |

**Очередь текстов уже сделана так, как советуют источники.** Строка в `unsent_texts` пишется в транзакции изменения, а отправляет её отдельный поток. Это outbox из [README Гжибека](https://github.com/kgrzybek/modular-monolith-with-ddd/blob/91c8ef24b4cb6ef558c95d8267fa07d68c7059f8/README.md#37-modules-integration). У него outbox принадлежит модулю, который сообщает об изменениях. По этой логике `unsent_texts` можно отдать и срезу `tasks`, тогда пересечений не останется. Я бы оставил отдельный срез: он меняется из-за Ассистента, а не из-за задач.

**Проверка «меняется вместе» против деления.** Описания таблиц трогали 13 коммитов, и в 9 из них менялся и движок. Поэтому граница между `sync` и `tasks` пока слабая. Самый осторожный вариант для Focus – выделить только `assistant_feed` и `time_results`.

**Автогенерация миграций в Focus опасна.** `migrations/env.py` передаёт пустой `MetaData()`, и Alembic предложил бы удалить все таблицы. Миграции здесь пишут руками, так что вреда нет. Честнее `target_metadata = None`: тогда `--autogenerate` откажется работать (проверено).

### Ассистент

Слои сверху вниз: `access` → `chat` → `search` → `consent` и `spending` → `functions` и `model` → `core`.

| Срез | Файлы | Таблицы |
| --- | --- | --- |
| `chat` | `chats.py`, `turns.py`, `replies.py`, `history.py`, `past_chats.py`, `agent.py`, `context.py`, `instructions.py`, `unique_calls.py` | `chats`, `replies`, `reply_events`, `messages` |
| `search` | `text_index.py`, `vectors.py`, `note_search.py`, `internal_api.py` | `text_indexes`, `indexed_texts`, `text_parts` |
| `consent` | `consent.py`, `beta.py` | `consents`, `beta_accounts` |
| `spending` | `spending.py`, `expenses.py` | `model_requests`, `message_days` |
| Без таблиц | `access.py`; `functions.py`; `model`: `chat_model.py`, `openrouter.py`, `embedder.py`, `scripted_model.py` | – |

| Где (`backend/services/assistant/src/assistant/`) | Что пересекает границу | Что сделать |
| --- | --- | --- |
| `consent.py:124` | `consent` удаляет `text_indexes` | Перенести в `search.forget(db, owner)`. Вызывать из `access.py:117-119` в той же транзакции, как требует [ADR-0016](../adr/0016-assistant-service-and-client-actions.md) |
| `text_index.py:46-50` | `search` делает JOIN `consents` и `beta_accounts` | `consent` отдаёт подзапрос «кому можно» |
| `text_index.py:60-62` | `search` блокирует строки `consents` | Блокировку включить в подзапрос `consent`: без неё отзыв в тот же миг мог бы оставить индекс |
| `tables.py:195` | внешний ключ `model_requests` → `replies` | Оставить строкой, `ON DELETE SET NULL`: расход переживает ответ |
| `access.py:117-119` | одна транзакция для согласия и чатов | Уже через функции, оставить |
| `chats.py:146-148`, `turns.py:255-258` | одна транзакция для согласия, чата и расходов | Уже через функции, оставить: ADR-0016 требует проверять лимит и согласие в транзакции запроса |
| `vectors.py:49`, `60` | `search` записывает расход | Уже через `Spending`, оставить |

Других запросов к чужим таблицам в сервисе я не нашёл. Чтобы папки не дали кругов, нужно перенести:

- `length_of` из `history.py` в `model`: её берёт `spending.py:32`;
- `functions.py` в отдельный пакет ниже срезов: его берут `note_search.py:20-22`, `turns.py:23`, `scripted_model.py:19`;
- зависимости FastAPI из `endpoints.py:10-12` к срезам: сейчас общий файл импортирует `consent`, `replies` и `spending`;
- `Limits` и `limits_from` из `settings.py` в `spending`, `InternalAccess` – в `search`. Остальной `settings.py` собирает приложение и стоит рядом с `app.py`.

Здесь деление даёт больше всего: 11 таблиц и 30 файлов. Проверка по истории: из 11 коммитов с кодом сервиса четыре затронули больше одного среза с таблицами. Выборка мала.

### Что ещё учесть

- **Команды – часть интерфейса.** `python -m sso.accounts`, `assistant.beta` и `assistant.expenses` записаны в README, `tooling/stand.sh`, `tooling/try-assistant.sh` и `docs/assistant-production.md`. Для пакета `sso/accounts/` поможет `__main__.py`, для двух других нужен тонкий модуль на старом месте.
- **Таблицы Focus читает не только Focus.** PowerSync берёт колонки по публикации и `infra/powersync/service.yaml`. Для него это контракт на уровне базы.
- **Удаление аккаунта пройдёт через все срезы.** Сейчас таблицы всех трёх баз перечисляет `infra/assistant/forget-check-account.sh`. Когда удаление появится в продукте, каждый срез должен дать свою функцию «забыть аккаунт», иначе новая таблица останется забытой.
- **Порядок работ:** сначала перенести запросы к владельцам без смены папок, потом разложить Ассистента и включить `layers`, потом решать про sso и Focus. Если правило примут, его место – уточнение в ADR-0004.

## Что не проверено

- **Комментарии Богарда к его статье.** Поиск приводит оттуда слова «just don't call one feature from another», но сами комментарии (Disqus) прочитать не удалось. Как его позицию я их не использую.
- **Отдельной статьи Богарда о таблицах и срезах** я не нашёл. Вывод о нём сделан по статье 2018 года, слайдам и примеру кода.
- **Книги** Эванса, Вернона и Мартина целиком не читал, только открытый DDD Reference и статьи.
- **Числа импортов** в Dispatch и Polar посчитаны простым шаблоном, это порядок величины. Коммиты по срезам посчитаны по именам файлов.
- **Предложенные раскладки не собраны.** Зависимости проверены по импортам, тесты и сервисы не запускались.
