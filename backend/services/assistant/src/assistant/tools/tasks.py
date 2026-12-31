"""New tasks, and changes of the ones there are."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel, Field

from assistant.tools.common import (
    Arguments,
    Cancelled,
    Day,
    Priority,
    TaskReference,
    Time,
)
from assistant.tools.repeats import Repeat

webhooks = APIRouter()


class NewTask(Arguments):
    title: Annotated[
        str,
        Field(
            max_length=500,
            description="Коротко, без дня, времени и того, что стало подзадачами",
        ),
    ]
    day: Annotated[
        Day | None,
        Field(
            description="null – без даты. «После завтра», как бы его ни написали, – это послезавтра. Названный день относится и к следующим делам фразы, пока не назван "
            "другой. Не предлагай на сегодня время, которое уже прошло, если человек сам не сказал «сегодня». "
            "Для повтора это первый день; null – с сегодняшнего"
        ),
    ] = None
    time: Annotated[Time | None, Field(description="Только вместе с днём")] = None
    project: Annotated[
        UUID | None,
        Field(
            description="id проекта, который человек назвал для этой задачи, сам не подбирай; null – «Входящие»"
        ),
    ] = None
    labels: Annotated[
        list[UUID],
        Field(
            max_length=50,
            description="id меток, которые человек назвал для этой задачи. Сам не добавляй",
        ),
    ] = []
    repeat: Repeat | None = None
    subtasks: Annotated[
        list[str], Field(max_length=50, description="Названия подзадач")
    ] = []


class ProposeCreate(Arguments):
    tasks: Annotated[list[NewTask], Field(min_length=1, max_length=50)]


class CreatedSubtask(BaseModel):
    id: UUID
    title: str


class CreatedTask(BaseModel):
    """A task as the person has added it, with what they have corrected in the card."""

    id: UUID
    title: str
    day: Day | None
    time: Time | None
    project: UUID | None
    labels: list[UUID]
    repeat: Repeat | None
    subtasks: list[CreatedSubtask]


class TasksCreated(BaseModel):
    status: Literal["applied"]
    tasks: list[CreatedTask]


@webhooks.post("propose_create", operation_id="proposeCreate")
def propose_create(arguments: ProposeCreate) -> TasksCreated | Cancelled:
    """Предложить новые задачи. Человек видит карточку, правит её и добавляет задачи сам.

    Только для новых дел. Если вся просьба – как часто повторять одно дело, сначала поищи его find_tasks: уже
    записанному меняют повтор через propose_repeat. Задачу, которая уже есть, меняют propose_changes, propose_subtasks и propose_delete: копию
    вместо неё не предлагай.
    Проект и метки указывай, только если человек сам их назвал: уроку не ставь метку «языки», а встрече – проект.
    Названного проекта или метки нет – скажи об этом рядом с карточкой.
    До его решения ничего не создано. В ответе – то, что он добавил на деле, или отказ.
    """
    raise NotImplementedError("The client carries it out")


class TaskChange(Arguments):
    """What is not named, or null, stays as it is."""

    ids: Annotated[
        list[TaskReference],
        Field(
            min_length=1,
            max_length=50,
            description="id задач, которые меняются одинаково. День повтора – с @, иначе ближайший",
        ),
    ]
    title: Annotated[
        str | None, Field(max_length=500, description="Новое название одной задачи")
    ] = None
    day: Annotated[
        str | None,
        Field(
            pattern=r"^(\d{4}-\d\d-\d\d|none)$",
            description="Новый день, ГГГГ-ММ-ДД; none – убрать дату. У повтора переносится только этот день, "
            "убрать его нельзя. Дело «раз в неделю» остаётся в своей неделе, none – день не выбран",
        ),
    ] = None
    time: Annotated[
        str | None,
        Field(
            pattern=r"^(([01]\d|2[0-3]):[0-5]\d|none)$",
            description="Новое время, ЧЧ:ММ; none – убрать. У задачи без дня назови и day. У повтора время одно на "
            "все дни: для одного дня его не изменить. Скажи это и предложи propose_repeat с новым временем с этого дня",
        ),
    ] = None
    project: Annotated[
        str | None,
        Field(
            max_length=200,
            description='id проекта из <app_data>; "inbox" – «Входящие»',
        ),
    ] = None
    priority: Annotated[Priority | Literal["none"] | None, Field()] = None
    add_labels: Annotated[
        list[UUID], Field(max_length=50, description="id меток, которые добавить")
    ] = []
    remove_labels: Annotated[
        list[UUID], Field(max_length=50, description="id меток, которые снять")
    ] = []
    note: Annotated[
        str | None,
        Field(
            max_length=50_000,
            description="Новая заметка целиком вместо прежней; none – убрать",
        ),
    ] = None
    add_to_note: Annotated[
        str | None,
        Field(
            max_length=20_000,
            description="Дописать в конец заметки. Прежнюю для этого не читай",
        ),
    ] = None
    mark: Annotated[
        Literal["done", "open", "skipped"] | None,
        Field(
            description="done – отметить выполненной, open – снять отметку или пропуск, skipped – пропустить "
            "неделю, только для повтора «раз в неделю»"
        ),
    ] = None


class ProposeChanges(Arguments):
    changes: Annotated[
        list[TaskChange],
        Field(
            min_length=1,
            max_length=50,
            description="Одинаковая правка многих задач – одна запись со всеми ids, а не по записи на каждую",
        ),
    ]


class ChangedTask(BaseModel):
    """A task the person has changed: beside the title there are only the values that are new."""

    id: TaskReference
    title: str
    day: Annotated[Day | None, Field(description="null – the day is taken away")] = None
    time: Annotated[Time | None, Field(description="null – it is taken away")] = None
    project: Annotated[UUID | None, Field(description="null – «Входящие»")] = None
    priority: Priority | None = None
    add_labels: list[UUID] = []
    remove_labels: list[UUID] = []
    note: str | None = None
    add_to_note: str | None = None
    mark: Literal["done", "open", "skipped"] | None = None


class TasksChanged(BaseModel):
    status: Literal["applied"]
    changed: list[ChangedTask]


@webhooks.post("propose_changes", operation_id="proposeChanges")
def propose_changes(arguments: ProposeChanges) -> TasksChanged | Cancelled:
    """Предложить изменить задачи, которые уже есть: день, время, название, проект, приоритет, метки, заметку, отметку.

    Человек видит «было → стало» каждой задачи и применяет карточку сам.
    Сначала узнай id каждой задачи. Задачу, о которой сказано хоть одним словом («смета», «к ужину»), найди
    find_tasks, даже если на экране открыта другая: seen годится только для «эта», «её» без названия. Просроченные –
    where = overdue. Бери все подходящие и ничего сверх просьбы; если непонятно, какую из похожих, спроси ask_choice.
    Все правки одной просьбы – в одном вызове, каждая у той задачи, о которой сказана. Указывай только то, что меняется.
    Правило повтора, его время и конец меняет propose_repeat.
    Вернуть удалённую задачу ты не можешь: это делают в «Удалённых».
    """
    raise NotImplementedError("The client carries it out")


class ProposeSubtasks(Arguments):
    task: TaskReference
    titles: Annotated[
        list[str],
        Field(
            min_length=1,
            max_length=50,
            description="Названия новых подзадач, коротко и по порядку",
        ),
    ]


class TaskNamed(BaseModel):
    id: UUID
    title: str


class SubtasksAdded(BaseModel):
    status: Literal["applied"]
    parent: TaskNamed
    added: list[CreatedSubtask]


@webhooks.post("propose_subtasks", operation_id="proposeSubtasks")
def propose_subtasks(arguments: ProposeSubtasks) -> SubtasksAdded | Cancelled:
    """Предложить подзадачи для задачи, которая уже есть. Человек правит названия и добавляет их сам.

    «Разбей на шаги» – прочитай задачу get_task и предложи от трёх до семи конкретных шагов без тех, что уже есть.
    У подзадачи своих подзадач не бывает.
    """
    raise NotImplementedError("The client carries it out")


class ProposeDelete(Arguments):
    tasks: Annotated[list[TaskReference], Field(min_length=1, max_length=50)]


class TasksDeleted(BaseModel):
    status: Literal["applied"]
    deleted: list[TaskNamed]


@webhooks.post("propose_delete", operation_id="proposeDelete")
def propose_delete(arguments: ProposeDelete) -> TasksDeleted | Cancelled:
    """Предложить удалить задачи. Человек видит их и удаляет сам, вернуть их можно из «Удалённых».

    Только если человек просит удалить. Сделано – это отметка, а не удаление.
    Сначала найди задачи find_tasks. Повторяющаяся задача удаляется целиком, со всеми днями. Если человек назвал один
    её день («йогу в среду»), не вызывай функцию: скажи, что один день удалить нельзя, и предложи его перенести,
    а «раз в неделю» – пропустить.
    """
    raise NotImplementedError("The client carries it out")
