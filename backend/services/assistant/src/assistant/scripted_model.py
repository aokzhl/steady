"""The model that answers by a script: for the local environment, the stand and CI, without a key."""

from asyncio import sleep
from collections.abc import AsyncIterator

from pydantic_ai import ModelMessage, UserPromptPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

WORD_PAUSE = 0.05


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


async def answer(messages: list[ModelMessage], _: AgentInfo) -> AsyncIterator[str]:
    said = last_words(messages)
    text = f"Это подставная модель. Вы написали: {said}" if said else "Готово."
    for word in text.split(" "):
        yield word + " "
        await sleep(WORD_PAUSE)


def scripted_model() -> FunctionModel:
    return FunctionModel(stream_function=answer, model_name="scripted")
