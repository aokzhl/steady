"""The rule of a repeated task."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel, Field

from assistant.tools.common import Arguments, Cancelled, Day, TaskReference, Time

webhooks = APIRouter()

WeekDay = Annotated[int, Field(ge=1, le=7)]


class Repeat(Arguments):
    kind: Annotated[
        Literal["daily", "weekdays", "days", "weekly"],
        Field(
            description="daily – каждый день, weekdays – по будням, days – по названным дням недели: «по "
            "понедельникам» – это days с [1]. weekly – раз в неделю, когда день недели не назван. Других повторов нет: если просят другой, например раз в "
            "пять дней или раз в месяц, не подменяй его. Скажи, что такого нет, и предложи задачу на первый "
            "день без повтора."
        ),
    ]
    days: Annotated[
        list[WeekDay],
        Field(
            max_length=7,
            description="Только для kind = days: 1 – понедельник, 7 – воскресенье",
        ),
    ] = []


class ProposeRepeat(Arguments):
    task: TaskReference
    repeat: Annotated[
        Repeat | None,
        Field(description="Новое правило целиком. null – прежнее или конец повтора"),
    ] = None
    ends: Annotated[
        bool, Field(description="true – закончить повтор, тогда repeat и time не нужны")
    ] = False
    from_day: Annotated[
        Day | None,
        Field(
            description="С какого дня действует, не раньше сегодня. Для ends – первый день, когда дела уже нет: «с "
            "понедельника больше не бегаю» – этот понедельник, «последний раз в пятницу» – суббота. Человек не назвал "
            "дня – оставь null, сам не подбирай: новое правило начнётся сегодня, а конец будет после ближайшего раза"
        ),
    ] = None
    time: Annotated[
        str | None,
        Field(
            pattern=r"^(([01]\d|2[0-3]):[0-5]\d|none)$",
            description="Новое время всех дней с этого, ЧЧ:ММ; none – убрать. null – прежнее",
        ),
    ] = None


class RepeatedTask(BaseModel):
    id: UUID
    title: str
    repeat: Annotated[
        Repeat | None, Field(description="null – it does not repeat any more")
    ]
    from_day: Annotated[
        Day,
        Field(description="Since when it is so; for an end the first day without it"),
    ]
    time: Time | None


class RepeatChanged(BaseModel):
    status: Literal["applied"]
    repeated: RepeatedTask


@webhooks.post("propose_repeat", operation_id="proposeRepeat")
def propose_repeat(arguments: ProposeRepeat) -> RepeatChanged | Cancelled:
    """Предложить новое правило повтора задачи, новое время всех её дней, конец повтора или сделать разовую задачу
    повторяющейся.

    Человек видит «было → стало» и день, с которого это действует, и применяет сам. Прошлые, выполненные, пропущенные и
    перенесённые дни не меняются. Сначала найди задачу find_tasks, даже если человек не сказал «измени»: «бассейн по вторникам
    и четвергам» или «список покупок составляю каждое воскресенье» – обычно о задаче, которая уже есть. Если такой нет,
    предложи новую через propose_create.
    Повторы бывают только такие: каждый день, по будням, по дням недели, раз в неделю. Просят другой, например «каждые
    пять дней», «раз в месяц» или «каждое первое число», – не вызывай функцию и не подменяй его похожим: скажи, что
    такого повтора в Steady пока нет, и назови те, что есть.
    Перенести, отметить или пропустить один день – это propose_changes, а не конец повтора.
    """
    raise NotImplementedError("The client carries it out")
