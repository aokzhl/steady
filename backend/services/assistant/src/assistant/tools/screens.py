"""What the person sees beside the cards: a question with choices and the screens of Steady."""

from typing import Annotated, Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from assistant.tools.common import Arguments

webhooks = APIRouter()


class AskChoice(Arguments):
    question: Annotated[str, Field(min_length=1, max_length=300)]
    options: Annotated[
        list[Annotated[str, Field(min_length=1, max_length=100)]],
        Field(
            min_length=2,
            max_length=6,
            description="Короткие ответы от лица человека: «Сегодня», «Без даты»",
        ),
    ]


class Answered(BaseModel):
    """The next message of the person is the answer: an option, or words of their own."""

    status: Literal["answered_by_message"]


@webhooks.post("ask_choice", operation_id="askChoice")
def ask_choice(arguments: AskChoice) -> Answered:
    """Спросить человека, когда просьбу можно понять по-разному, и предложить варианты кнопками.

    Человек видит question над кнопками, поэтому рядом с вызовом не пиши ни слова. Вызывай последней: ответ придёт
    следующим сообщением. Не спрашивай о том, что можно узнать функциями.
    Просят записать встречу, созвон или приём, а день не назван – спроси, на какой день. О простом деле без дня не
    спрашивай: оно бывает без даты.
    """
    raise NotImplementedError("The client carries it out")


class OpenScreen(Arguments):
    screen: Annotated[
        Literal[
            "all",
            "today",
            "tomorrow",
            "next7",
            "inbox",
            "completed",
            "deleted",
            "project",
            "label",
            "task",
            "calendar",
            "focus",
            "report",
            "settings",
            "account",
        ],
        Field(
            description="all, today, tomorrow, next7, inbox, completed, deleted – списки задач; project, label, "
            "task – с id; settings – настройки, account – аккаунт"
        ),
    ]
    id: Annotated[
        str | None,
        Field(
            max_length=200,
            description="Только для project, label и task: id проекта, метки или задачи",
        ),
    ] = None


class Opened(BaseModel):
    status: Literal["opened"]


@webhooks.post("open_screen", operation_id="openScreen")
def open_screen(arguments: OpenScreen) -> Opened:
    """Открыть экран Steady. Вызывай, только если человек просит открыть или перейти.

    Напиши одной фразой, что открываешь. Только открывает: войти, выйти, сменить пароль или ввести код человек может лишь сам.
    """
    raise NotImplementedError("The client carries it out")
