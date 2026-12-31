"""The time tools and the settings."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel, Field

from assistant.tools.common import Arguments, Cancelled, TaskReference

webhooks = APIRouter()


class PlanValues(BaseModel):
    """The settings of a pomodoro, the lengths in minutes."""

    work: int
    short_break: int
    long_break: int
    intervals: int
    long_break_after: int
    auto_break: bool
    auto_next: bool


class ProposeTimer(Arguments):
    action: Annotated[
        Literal["start", "pause", "resume", "stop"],
        Field(
            description="start – начать новую сессию, pause – поставить на паузу, resume – продолжить после паузы, "
            "stop – остановить"
        ),
    ]
    tool: Annotated[
        Literal["pomodoro", "stopwatch"] | None,
        Field(
            description="Только для start: pomodoro – помодоро, stopwatch – секундомер. Инструмент не назван – pomodoro. "
            "Таймера на произвольное время в Steady нет"
        ),
    ] = None
    task: Annotated[
        TaskReference | None,
        Field(
            description="Только для start: id задачи. Человек сказал, над чем работать («над отчётом»), – сначала найди "
            "задачу find_tasks. null – без задачи, только если о ней не сказано"
        ),
    ] = None


class TimerUsed(BaseModel):
    action: Literal["start", "pause", "resume", "stop"]
    tool: Literal["pomodoro", "stopwatch"]
    task: TaskReference | None
    title: str | None
    project: UUID | None
    plan: Annotated[
        PlanValues | None, Field(description="What a pomodoro was started with")
    ]


class TimerApplied(BaseModel):
    status: Literal["applied"]
    timer: TimerUsed


@webhooks.post("propose_timer", operation_id="proposeTimer")
def propose_timer(arguments: ProposeTimer) -> TimerApplied | Cancelled:
    """Предложить начать, поставить на паузу, продолжить или остановить помодоро или секундомер на этом Mac.

    Человек видит карточку и нажимает кнопку сам, до этого ничего не происходит, поэтому не пиши «Запускаю».
    Когда результат скажет applied, действие уже сделано: «Помодоро запущено.», «На паузе.», «Остановлено.»
    Для start с названным делом сначала найди его задачу find_tasks и передай её id: иначе время ни к чему не отнесётся.
    Идущую сессию знает приложение: для pause, resume и stop вызывай сразу, ничего не уточняя. Если ничего не
    запущено, вернётся ошибка – скажи об этом.
    start вызывай и тогда, когда сессия уже идёт: вторую приложение не начнёт, а карточка назовёт текущую и даст
    перейти к ней.
    Помодоро идёт по параметрам задачи или по общим, длину одного запуска ты изменить не можешь. Человек назвал её
    («на 40 минут») – предложи обычный запуск и рядом с карточкой скажи: «Длину меняют в меню задачи «Настроить помодоро…».»
    """
    raise NotImplementedError("The client carries it out")


class SettingsValues(Arguments):
    """What is not named stays as it is."""

    profile_name: Annotated[
        str | None,
        Field(
            max_length=48,
            description="Как зовут человека. Пустая строка убирает имя",
        ),
    ] = None
    theme: Annotated[
        Literal["light", "dark", "system"] | None,
        Field(description="light – светлая, dark – тёмная, system – как в системе"),
    ] = None
    work: Annotated[
        int | None, Field(ge=1, le=180, description="Рабочий интервал, минуты")
    ] = None
    short_break: Annotated[
        int | None, Field(ge=1, le=60, description="Короткий отдых, минуты")
    ] = None
    long_break: Annotated[
        int | None, Field(ge=1, le=120, description="Длинный отдых, минуты")
    ] = None
    intervals: Annotated[
        int | None, Field(ge=1, le=99, description="Сколько интервалов в сессии")
    ] = None
    long_break_after: Annotated[
        int | None,
        Field(ge=1, le=12, description="После скольких интервалов длинный отдых"),
    ] = None
    auto_break: Annotated[bool | None, Field(description="Отдых начинается сам")] = None
    auto_next: Annotated[
        bool | None, Field(description="Следующий интервал начинается сам")
    ] = None


class SettingsApplied(BaseModel):
    status: Literal["applied"]
    settings: SettingsValues


@webhooks.post("propose_settings", operation_id="proposeSettings")
def propose_settings(arguments: SettingsValues) -> SettingsApplied | Cancelled:
    """Предложить другую тему, имя профиля или общие параметры помодоро.

    «Меня зовут Лена» – это profile_name.
    Все настройки одной просьбы – в одном вызове, только то, о чём попросил человек. «Помодоро по 40 минут» – это work = 40 без остального.
    Нынешних значений ты не знаешь и не угадывай: просят «длиннее» или «короче» на сколько-то – не вызывай функцию, а
    спроси, сколько минут поставить. Если число за
    границами, функцию не вызывай и ближайшее не предлагай: назови границы и спроси. Человек увидит «было → стало» и решит сам, до этого ничего не изменится.
    """
    raise NotImplementedError("The client carries it out")
