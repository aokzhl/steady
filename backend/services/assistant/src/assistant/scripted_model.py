"""The model that answers by a script: for the local environment, the stand and CI, without a key.

It knows one phrase, the first example of the empty chat, and proposes the tasks of it. The days come from
what the client has told of its calendar, as with a real model.
"""

import json
import re
from asyncio import sleep
from collections.abc import AsyncIterator
from datetime import date, timedelta
from uuid import uuid4

from pydantic_ai import ModelMessage, ToolReturnPart, UserPromptPart
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, FunctionModel

WORD_PAUSE = 0.05
TASKS_PHRASE = "Завтра врач в 10, к среде собрать документы: паспорт и справка, по понедельникам зал"
WEDNESDAY, MONDAY = 2, 0


def last_words(messages: list[ModelMessage]) -> str | None:
    """What the person said last, or nothing when the reply goes on after the results of functions."""
    return next(
        (
            part.content
            for part in reversed(messages[-1].parts)
            if isinstance(part, UserPromptPart) and isinstance(part.content, str)
        ),
        None,
    )


def tasks_of_phrase(instructions: str) -> dict[str, object]:
    told = re.search(r"Сегодня (\d{4}-\d\d-\d\d)", instructions)
    today = date.fromisoformat(told[1]) if told else date.today()

    def next_day(weekday: int) -> str:
        return str(today + timedelta(days=(weekday - today.weekday() - 1) % 7 + 1))

    return {
        "tasks": [
            {
                "title": "Сходить к врачу",
                "day": str(today + timedelta(days=1)),
                "time": "10:00",
            },
            {
                "title": "Собрать документы",
                "day": next_day(WEDNESDAY),
                "subtasks": ["Паспорт", "Справка"],
            },
            {
                "title": "Зал",
                "day": next_day(MONDAY),
                "repeat": {"kind": "days", "days": [1]},
            },
        ]
    }


def words_after(messages: list[ModelMessage]) -> str:
    """What to say to the results of functions."""
    for part in messages[-1].parts:
        if isinstance(part, ToolReturnPart) and "cancelled" in str(part.content):
            return "Хорошо, ничего не меняю."
    return "Готово."


async def answer(
    messages: list[ModelMessage], info: AgentInfo
) -> AsyncIterator[str | dict[int, DeltaToolCall]]:
    said = last_words(messages)
    if said is None:
        text = words_after(messages)
    elif said == TASKS_PHRASE:
        text = "Получилось три задачи. Проверьте дни перед добавлением."
    else:
        text = f"Это подставная модель. Вы написали: {said}"
    for word in text.split(" "):
        yield word + " "
        await sleep(WORD_PAUSE)
    if said == TASKS_PHRASE:
        arguments = json.dumps(
            tasks_of_phrase(info.instructions or ""), ensure_ascii=False
        )
        yield {
            0: DeltaToolCall(
                name="propose_create",
                json_args=arguments,
                tool_call_id=f"call-{uuid4()}",
            )
        }


def scripted_model() -> FunctionModel:
    return FunctionModel(stream_function=answer, model_name="scripted")
