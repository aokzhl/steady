# Ассистент в production

Как Ассистент устроен на Railway и как владельцу его выключить, сменить ключ или модель и пустить человека в бету. Причины решений – в [ADR-0016](adr/0016-assistant-service-and-client-actions.md), хостинг – в [ADR-0014](adr/0014-railway-with-own-postgres.md), все переменные – в [README](../README.md#модель-и-лимиты-ассистента).

Команды запускаются из корня репозитория, где `railway status` называет проект `steady`. Ни одна не печатает секрет и не оставляет его в истории оболочки. `railway variable list` без `jq` печатает значения: так его не запускайте.

## Что где

| | |
| --- | --- |
| Сервис | `assistant` в [`.railway/railway.ts`](../.railway/railway.ts): Амстердам, до 512 МБ памяти. Перед выкладкой идут миграции, новая версия принимает запросы после `/health/ready` |
| Порт 8000 | Для приложений, на него ведут `assistant.steadyamal.com` и прежний адрес `*.up.railway.app`, который нужен установленным раньше копиям. Адрес приложения берут из `productionOrigins` (`frontend/packages/native-session/model/production-origins.ts`) |
| Порт 8001 | Для Focus, внутри проекта. Домена у него нет и быть не должно. Без `ASSISTANT_INTERNAL_SECRET` его никто не слушает |
| База | `assistant` в общем PostgreSQL, роль `assistant`, расширение `vector` |
| Секреты | `ASSISTANT_OPENROUTER_API_KEY`, `ASSISTANT_INTERNAL_SECRET` и его копия `FOCUS_ASSISTANT_SECRET` у Focus – скрытые (sealed). `ASSISTANT_DB_PASSWORD` – обычная, как пароли других ролей |

Focus от Ассистента не зависит: если сервиса нет, адрес или секрет неверны, он работает как обычно, а номера изменённых задач ждут в `unsent_texts`. В журнале Focus об этом одна строка, `Texts are not sent: …`, и ни слова из заметок.

Скрыта ли переменная, видно без значений:

```sh
railway variable list --service assistant --json | jq 'with_entries(select(.key | startswith("ASSISTANT"))) | map_values(. == null)'   # true – скрыта
```

## Выключить для всех

**Сразу**, если что-то идёт не так. Модели больше ничего не уходит, задачи и синхронизация работают, а открытый заново чат говорит «Ассистент пока не отвечает». Чаты, согласия и список беты остаются.

```sh
railway down --service assistant --yes                      # выключить
railway redeploy --service assistant --from-source --yes    # вернуть, соберётся последний коммит main
```

Без `--from-source` Railway откажет: удалённую выкладку он не повторяет. Слияние, которое меняет `backend/services/assistant` или сервис в `.railway/railway.ts`, запустит Ассистента снова.

**Надолго** – убрать всех из беты, сервис при этом работает. Кнопка и ⌘J исчезают, в настройках – «Пока доступен только участникам беты». Поисковый индекс удаляется через несколько секунд, чаты остаются.

```sh
railway ssh --service assistant -- sh -c 'cd /app && PYTHONPATH=src /opt/venv/bin/python -m assistant.beta list'    # сохраните номера, чтобы вернуть людей
railway ssh --service assistant -- sh -c 'cd /app && export PYTHONPATH=src && /opt/venv/bin/python -m assistant.beta list | cut -d" " -f1 | xargs -n1 /opt/venv/bin/python -m assistant.beta remove'
```

**Ключ утёк** – сначала выключите его на [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys), затем смените.

## Бета

```sh
railway ssh --service sso -- sh -c 'cd /app && PYTHONPATH=src /opt/venv/bin/python -m sso.accounts --id somebody@example.com'    # номер аккаунта
railway ssh --service assistant -- sh -c 'cd /app && PYTHONPATH=src /opt/venv/bin/python -m assistant.beta add 0b6f…'             # или remove
```

Действует со следующего запроса. Человек увидит кнопку, когда откроет Steady или настройки, и сначала Ассистент спросит согласие.

Расходы по месяцам: `railway ssh --service assistant -- sh -c 'cd /app && PYTHONPATH=src /opt/venv/bin/python -m assistant.expenses'`.

## Сменить ключ, модель, секреты

**Ключ OpenRouter.** У production свой ключ, с месячным лимитом $20 (Reset: monthly) – это второй рубеж после лимита сервиса. В настройках аккаунта OpenRouter выключена запись запросов и включено «ZDR only». Скопируйте новый ключ и выполните:

```sh
pbpaste | tr -d '[:space:]' | railway variable set ASSISTANT_OPENROUTER_API_KEY --stdin --service assistant && pbcopy </dev/null
```

Перезапустится только Ассистент. Проверьте командой выше, что переменная осталась скрытой, иначе скройте её снова: сервис → Variables → ⋮ → Seal. Когда чат ответит, удалите старый ключ в OpenRouter.

**Модель.** Сначала [сравните](assistant.md#проверить-модель-или-указания), затем измените `ASSISTANT_CHAT_MODEL` и `ASSISTANT_FALLBACK_MODEL` в `.railway/railway.ts` через pull request: слияние перезапустит только Ассистента. Модели другого провайдера нужны ещё `ASSISTANT_CHAT_PROVIDERS` или `ASSISTANT_FALLBACK_PROVIDERS` там же, и новый получатель данных спросит согласие у всех заново. Провайдера, которого нет в `PROVIDERS` (`assistant/consent/providers.py`), сначала добавьте туда, иначе выкладка не пройдёт и останется прежняя. Обе модели должны подходить к `ASSISTANT_CHAT_THINKING` и к предельным ценам из [README](../README.md#модель-и-лимиты-ассистента). Приложения не обновляются.

Срочно то же делает `railway variable set ASSISTANT_CHAT_MODEL=… --service assistant`, но перенесите значение в `.railway/railway.ts`: файл владеет переменными, и следующее применение вернёт прежнее.

**Секрет Focus и Ассистента.** Между двумя перезапусками Focus получает отказ, тексты ждут и уходят после.

```sh
(secret=$(openssl rand -hex 32)
 printf %s "$secret" | railway variable set ASSISTANT_INTERNAL_SECRET --stdin --service assistant
 printf %s "$secret" | railway variable set FOCUS_ASSISTANT_SECRET --stdin --service focus)
```

**Пароль роли в базе.** Новый даёт тот же скрипт, что создаёт базу. Сразу после него перезапустите сервис: новые соединения со старым паролем не откроются.

```sh
infra/assistant/provision-production.sh && railway redeploy --service assistant --yes
```

## База с нуля

PostgreSQL создаёт роли сам только на пустом томе, и Ассистента среди них нет: правка в `infra/postgres` перезапускает базу всех сервисов. Поэтому на новом томе до выкладки Ассистента запустите `infra/assistant/provision-production.sh`. Сервис `assistant` на Railway к этому времени должен быть, хотя бы пустой (`railway add --service assistant`): туда записывается пароль. Скрипт создаёт роль, базу и расширение, даёт роли новый пароль и записывает его в `ASSISTANT_DB_PASSWORD`. Если он прервался, запустите ещё раз. Без расширения миграция `0004` останавливает выкладку, остальные сервисы работают.

## Проверить в собранном Steady.app

Сценарий собирает приложение и входит в production с двух новых «Mac» под отдельным аккаунтом `assistant-check@steady.test` и проходит согласие, задачи из текста, перенос с отменой, поиск по смыслу и отключение. Отвечает настоящая модель, прогон стоит меньше цента. В другой аккаунт он не входит, потому что удаляет в своём все задачи. Обычный Steady на этом Mac и его данные не затронуты.

```sh
# Временный аккаунт: пароль лежит в файле, который читаете только вы, и удаляется вместе с ним
(umask 077; openssl rand -hex 16 >~/.steady-check)
account=$(railway ssh --service sso -- sh -c 'cd /app && PYTHONPATH=src /opt/venv/bin/python -m sso.accounts --password-stdin assistant-check@steady.test' <~/.steady-check); echo "$account"
railway ssh --service assistant -- sh -c "cd /app && PYTHONPATH=src /opt/venv/bin/python -m assistant.beta add $account"

mise run assistant:production         # около двух минут
mise run assistant:production stop    # ещё и без Ассистента: сценарий скажет, когда выключить сервис и когда вернуть
mise run assistant:phone              # iPhone и Mac, см. ниже

# Удалить аккаунт со всеми данными. Запись о расходах остаётся: её считает лимит месяца
infra/assistant/forget-check-account.sh && rm ~/.steady-check
```

### На iPhone

`mise run assistant:phone` ставит на симулятор ту же релизную сборку, что получает человек, и открывает рядом Steady.app с тем же аккаунтом. Телефон проходит согласие, задачи из текста, перенос с отменой, поиск по смыслу, секундомер, чат, начатый на Mac, и два длинных ответа: приложение свёрнуто, потом выгружено посреди ответа. Mac по просьбе сценария проверяет, что изменения до него дошли. Прогон занимает около шести минут и стоит около цента. Пароль берётся из того же файла, журналы с ним команда удаляет.

`mise run assistant:phone outside` проверяет аккаунт, которого нет в бете: кнопки нет, настройки называют причину. Запускайте её до `assistant.beta add`.

Блокировку телефона и смену Wi-Fi на мобильную сеть симулятор не умеет, это проверяют на [настоящем iPhone](https-and-builds.md#настоящий-iphone).
