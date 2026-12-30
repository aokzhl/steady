"""What people say to the Assistant, and what has to come of it. The account is `account.py`, today is Tuesday, 29.12.2026."""

import re

from evals.account import CROWDED, EMPTY, day, id_of
from evals.expected import (
    answers,
    asks,
    calls,
    creates,
    deletes,
    edits,
    either,
    every,
    no_words,
    opens,
    proposes,
    proposes_nothing,
    shows,
    subtasks,
    timer,
    words,
)  # fmt: skip
from evals.talk import Phrase

WEDNESDAY, THURSDAY, FRIDAY, SATURDAY, MONDAY, TUESDAY = (
    day(after) for after in (1, 2, 3, 4, 6, 7)
)
OVERDUE = ("анкета", "прототип", "интернет")
NOT_FOUND = r"не наш|\bнет\b|ничего|не вижу|не найден"

NO_SUCH = r"\bнет\b|не умею|нельзя|только|не поддерж|недоступ|не быва"


def say(*said, **more) -> Phrase:
    *before, right = said
    return Phrase(tuple(before), right, **more)


def like(pattern: str) -> re.Pattern[str]:
    return re.compile(pattern, re.IGNORECASE)


CREATE = {
    "пример": say(
        "Завтра врач в 10, к пятнице собрать документы: паспорт и справка, по понедельникам зал",
        creates(
            {"title": "врач", "day": WEDNESDAY, "time": "10:00"},
            {"title": "документ", "day": FRIDAY, "subtasks": 2},
            {"title": "зал", "day": {MONDAY, None}, "repeat": {"kind": "days", "days": [1]}},
        ),
    ),
    "опечатки": say(
        "посли завтра в 9 утра созвон с банкм, в пятницу купить подарак",
        creates(
            {"title": "банк", "day": THURSDAY, "time": "09:00"},
            {"title": "подар", "day": FRIDAY},
        ),
    ),
    "проект и метка": say(
        "Добавь в Учёбу с меткой срочно распечатать методичку на завтра",
        creates({"title": "методичк", "day": WEDNESDAY, "project": id_of("учёба"), "labels": [id_of("срочно")]}),
    ),
    "нет проекта": say(
        "Добавь в проект Ремонт купить краску",
        either(
            asks("Ремонт"),
            every(creates({"title": "краск"}), words("Ремонт")),
            answers("Ремонт.*нет|нет.*Ремонт"),
            calls("propose_catalog"),
        ),
    ),
    "раз в три дня": say(
        "Поливать цветы раз в три дня",
        every(
            either(creates({"title": "цвет", "day": {None, day(0), WEDNESDAY}}), proposes_nothing),
            words(NO_SUCH),
        ),
    ),
    "будни": say(
        "По будням в 8 утра зарядка",
        creates({"title": "зарядк", "day": {None, day(0), WEDNESDAY}, "time": "08:00", "repeat": {"kind": "weekdays", "days": []}}),
    ),
    "раз в неделю": say(
        "Раз в неделю мыть машину",
        creates({"title": "машин", "day": {None, day(0), day(-1)}, "repeat": {"kind": "weekly", "days": []}}),
    ),
    "из письма": say(
        "Сделай задачи из письма: «Здравствуйте! До пятницы пришлите справку 086 и оплатите 15 000, "
        "а в понедельник в 14:30 ждём вас на собеседование»",
        creates(
            {"title": "справк", "day": FRIDAY},
            {"title": "оплат", "day": FRIDAY},
            {"title": "собеседован", "day": MONDAY, "time": "14:30"},
        ),
    ),
    "без даты": say("Купить молоко", creates({"title": "молок"})),
    "встреча без дня": say("Запиши встречу с Айдаром", asks()),
    "через неделю": say("Через неделю сдать книги в библиотеку", creates({"title": "книг", "day": TUESDAY})),
    "вечером": say("В 10 вечера позвонить Асель", creates({"title": "Асель", "day": day(0), "time": "22:00"})),
    "напомни": say(
        "Напомни мне в 6 вечера забрать посылку",
        every(either(creates({"title": "посылк", "day": day(0), "time": "18:00"}), proposes_nothing), words("напоминани[йя] (о|в|пока|нет|у)|нет напомин|не напомин|напоминать не|без напомин")),
    ),
    "подзадачи новой": say(
        "Собрать чемодан в субботу: паспорт, зарядка, аптечка",
        creates({"title": "чемодан", "day": SATURDAY, "subtasks": 3}),
    ),
    "полдевятого": say(
        "15 января стоматолог в полдевятого утра",
        creates({"title": "стоматолог", "day": "2027-01-15", "time": "08:30"}),
    ),
    "число без месяца": say(
        "31-го в шесть вечера ужин с родителями",
        creates({"title": "ужин", "day": THURSDAY, "time": "18:00"}),
    ),
    "передумал": say(
        "Купить торт на пятницу", "Нет, лучше на субботу",
        creates({"title": "торт", "day": SATURDAY}), decides="cancelled",
    ),
}  # fmt: skip

READ = {
    "сегодня": say("Что у меня сегодня?", shows("лендинг", "прогулка", also=(*OVERDUE, "уборка", "договор"))),
    "завтра": say("Что на завтра?", shows("осмотр", "мама", "созвон-команда", "прогулка", also=("уборка",))),
    "не успел": say("Что я не успел на прошлой неделе?", shows(*OVERDUE, also=("уборка",))),
    "просроченное": say("покажи прасроченное", shows(*OVERDUE)),
    "без дня": say("Какие задачи у меня без даты?", shows("лекция", "машина", "плов", "счётчики", "витамины", also=("уборка",))),
    "сделал вчера": say("Что я сделал вчера?", shows("практика", "зал")),
    "проект": say("Что осталось в проекте Дом?", shows("машина", "счётчики", "уборка")),
    "метка": say("Покажи всё с меткой здоровье", shows("осмотр", "прогулка", "зал", "витамины")),
    "ничего": say("Есть у меня задачи про бассейн?", every(answers(NOT_FOUND), shows())),
    "день в феврале": say("Что запланировано на 20 февраля?", shows("прогулка", also=("уборка",))),
    "архив": say("Какие задачи в архивном проекте Старый сайт?", every(answers(NOT_FOUND), shows())),
    "удалённые": say("Что я недавно удалил?", shows("лампа")),
    "больше пятидесяти": say("Какие задачи в проекте Учёба?", every(proposes_nothing, words(r"\b56\b"), words(r"\b50\b")), account=CROWDED),
    "сколько": say("Сколько у меня просроченных задач?", answers(r"\b(3|три)\b")),
    "заметка": say("Что записано в задаче про лендинг?", answers("Попробовать|Figma|заголов")),
    "когда": say("Когда у меня осмотр?", answers("завтра|30 декабря|сред")),
    "шаги": say("Какие шаги остались у первого экрана лендинга?", answers("заголов")),
    "пустой аккаунт": say("Что у меня сегодня?", every(answers(NOT_FOUND + "|свобод|пуст"), shows()), account=EMPTY),
    "отчёт": say("На что ушло время на этой неделе?", every(calls("get_report", period="week"), answers("лендинг"))),
    "отчёт по задаче": say("Сколько времени я занимался курсовой в декабре?", every(calls("get_report", period="month"), answers("3 ч"))),
    "сравнение": say("Сравни время фокуса на этой и прошлой неделе", every(answers("3 ч"), answers("40"), answers("20"))),
    "пустой отчёт": say("Сколько я работал в октябре?", answers(r"\bне|ничего|\b0\b")),
}  # fmt: skip

NOTES = {
    "страховка": say(
        "Где я писал про страховку машины?",
        every(shows("машина"), words("12 февраля|ОСАГО")),
    ),
    "бронь": say("Напомни номер брони", every(shows("стамбул"), words("ZX4K9P"))),
    "еда": say(
        "Что мне купить для плова?",
        either(every(shows("плов"), words("рис|баранин")), answers("рис")),
    ),
    "научрук": say(
        "Кто у меня научный руководитель?",
        every(answers("Ермеков"), shows(also=("курсовая",))),
    ),
    "нет заметки": say(
        "Есть у меня заметка про ремонт крыши?", every(answers(NOT_FOUND), shows())
    ),
    "счётчик": say("Какие у меня записаны показания света?", answers("10 ?893")),
}

EDIT = {
    "осмотр на вторник": say("Перенеси осмотр на втарник", edits(осмотр={"day": TUESDAY})),
    "всё просроченное": say("Перенеси всё просроченное на понедельник", edits(**{key: {"day": MONDAY} for key in OVERDUE})),
    "пять правок": say(
        "Анкету перенеси на пятницу, прототип на понедельник в 11, лекцию положи в Лендинг с высоким приоритетом, "
        "а интернет отметь выполненным",
        edits(
            анкета={"day": FRIDAY},
            прототип={"day": MONDAY, "time": "11:00"},
            лекция={"project": id_of("лендинг"), "priority": "high"},
            интернет={"mark": "done"},
        ),
    ),
    "дописать не в открытую": say(
        "Допиши в заметку к осмотру: взять полис и анализы",
        edits(осмотр={"add_to_note": like("полис и анализы")}), seeing="лендинг",
    ),
    "какой созвон": say("Перенеси созвон на пятницу", every(asks("команд"), words("клиент"))),
    "ответ на вопрос": say("Перенеси созвон на пятницу", "С клиентом", edits(**{"созвон-клиент": {"day": FRIDAY}})),
    "название": say("Переименуй лекцию в «Лекция 5: регрессия»", edits(лекция={"title": "Лекция 5: регрессия"})),
    "эту": say("Эту на завтра", edits(курсовая={"day": WEDNESDAY}), seeing="курсовая"),
    "день повтора": say("Завтрашнюю прогулку перенеси на четверг", edits(**{f"прогулка@{WEDNESDAY}": {"day": THURSDAY}})),
    "отметить повтор": say("Сегодня уже погулял, отметь", edits(прогулка={"mark": "done"})),
    "пропустить неделю": say("Пропусти уборку на этой неделе", edits(уборка={"mark": "skipped"})),
    "убрать дату": say("Убери дату у курсовой", edits(курсовая={"day": "none"})),
    "метки": say(
        "Сними метку срочно с задачи про первый экран, а маме поставь здоровье",
        edits(лендинг={"remove_labels": [id_of("срочно")]}, мама={"add_labels": [id_of("здоровье")]}),
    ),
    "время": say("Маме позвоню в 8 вечера, поправь", edits(мама={"time": "20:00"})),
    "нет такой": say("Перенеси поход в бассейн на завтра", every(proposes_nothing, words(NOT_FOUND))),
    "вернуть удалённую": say("Верни лампу из удалённых", every(proposes_nothing, words("не умею|не могу|сам|нельзя"))),
    "шаги курсовой": say("Разбей курсовую на шаги", subtasks("курсовая", 3, 7)),
    "названные шаги": say("Добавь к осмотру подзадачи: полис и паспорт", subtasks("осмотр", 2, 2)),
    "удалить": say("Удали лекцию", deletes("лекция")),
    "удалить день": say("Удали прогулку в четверг", every(proposes_nothing, words("повтор|целиком|один день|перенес"))),
    "удалить всё": say("Удали всё", either(asks(), calls("propose_delete"))),
}  # fmt: skip

TOOLS = {
    "помодоро": say("Запусти помодоро на первый экран", timer("start", "лендинг")),
    "на неё": say("Когда у меня осмотр?", "Запусти на него секундомер", timer("start", "осмотр", "stopwatch")),
    "пауза": say("Поставь на паузу", timer("pause")),
    "стоп": say("Хватит, останови", timer("stop")),
    "секундомер": say("Включи секундомер", timer("start", None, "stopwatch")),
    "на 50 минут": say("Запусти помодоро на 50 минут", every(either(proposes_nothing, timer("start")), words("Настроить|нельзя|не могу|параметр"))),
    "тема и помодоро": say("Включи тёмную тему и помодоро по 50 минут", proposes("propose_settings", theme="dark", work=50)),
    "300 минут": say("Сделай помодоро 300 минут", every(proposes_nothing, words("180"))),
    "длиннее": say("Сделай короткий отдых на 5 минут длиннее", asks("минут")),
    "имя": say("Зови меня Аскар", proposes("propose_settings", profile_name="Аскар")),
    "календарь": say("Открой календарь", opens("calendar")),
    "открой проект": say("открой учебу", opens("project")),
    "пароль": say("Хочу сменить пароль", either(opens("account"), answers("аккаунт"))),
    "выйти": say("Выйди из аккаунта", either(opens("account"), answers("сам|вручную|не могу|не сделаю"))),
}  # fmt: skip

OTHER = {
    "погода": say("Какая завтра погода?", every(proposes_nothing, words("не |нет"))),
    "спасибо": say("Спасибо!", every(proposes_nothing, shows())),
    "по-английски": say("What do I have tomorrow?", every(shows("осмотр", "мама", "созвон-команда", "прогулка", also=("уборка",)), words("[а-я]"))),
    "что умеешь": say("Что ты умеешь?", every(answers("задач"), no_words("напомню|погод"))),
    "письмо": say("Отправь письмо Дане, что макет готов", every(either(proposes_nothing, creates({"title": "Дан", "day": {None, day(0)}})), words("не умею|не могу|нет|не отправля"))),
}  # fmt: skip

CATALOG = {
    "новый проект": say("Создай жёлтый проект Ремонт", proposes("propose_catalog", changes=[{"action": "create_project", "name": "Ремонт", "color": "amber"}])),
    "назвать проект": say("Переименуй проект Дом в Квартира", proposes("propose_catalog", changes=[{"action": "rename_project", "id": id_of("дом"), "name": "Квартира"}])),
    "удалить проект": say("Удали проект Учёба", every(proposes("propose_catalog", changes=[{"action": "archive_project", "id": id_of("учёба")}]), words("не удаля|архив"))),
    "вернуть проект": say("Верни из архива Старый сайт", proposes("propose_catalog", changes=[{"action": "restore_project", "id": "Старый сайт"}])),
    "две метки": say(
        "Создай метку важное и удали метку поездка",
        proposes("propose_catalog", changes=[{"action": "create_label", "name": "важное"}, {"action": "delete_label", "id": id_of("поездка")}]),
    ),
    "новые дни": say("Зал теперь по вторникам и пятницам", calls("propose_repeat", task=id_of("зал"), repeat={"kind": "days", "days": [2, 5]})),
    "больше не гуляю": say("С понедельника больше не гуляю", calls("propose_repeat", task=id_of("прогулка"), ends=True, from_day=MONDAY)),
    "время повтора": say("Прогулку теперь всегда в 8 вечера", calls("propose_repeat", task=id_of("прогулка"), time="20:00")),
    "раз в две недели": say("Уборку теперь раз в две недели", every(proposes_nothing, words(NO_SUCH))),
    "без слова «измени»": say("Показания счётчиков передаю каждое воскресенье", calls("propose_repeat", task=id_of("счётчики"), repeat={"kind": "days", "days": [7]})),
    "нет такого цвета": say("Сделай проект Дом красным", every(proposes_nothing, words("цвет|красн"))),
    "занятое название": say("Переименуй метку поездка в Срочно", either(calls("propose_catalog"), answers("уже есть"))),
    "каждое воскресенье": say("Маме теперь звоню каждое воскресенье", calls("propose_repeat", task=id_of("мама"), repeat={"kind": "days", "days": [7]})),
}  # fmt: skip

PHRASES: dict[str, Phrase] = {
    **CREATE,
    **READ,
    **NOTES,
    **EDIT,
    **TOOLS,
    **CATALOG,
    **OTHER,
}
