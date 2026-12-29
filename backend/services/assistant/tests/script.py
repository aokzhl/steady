"""A model that follows a script and keeps what it was shown."""

import asyncio
from collections.abc import AsyncIterator
from threading import Event
from typing import Any

from pydantic_ai import ModelMessage, ToolDefinition
from pydantic_ai.messages import ToolReturnPart, UserPromptPart
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, FunctionModel


class Gate(Event):
    """The model stops here until the test opens the gate."""


def call(name: str, arguments: str, call_id: str) -> dict[int, DeltaToolCall]:
    return {0: DeltaToolCall(name=name, json_args=arguments, tool_call_id=call_id)}


class Script:
    """Each list is the answer to one request: text, a call, a gate to wait at or an error to fail with."""

    def __init__(self, *answers: list[Any]):
        self.answers = list(answers)
        self.requests: list[list[ModelMessage]] = []
        self.settings: list[Any] = []
        self.instructions: list[str] = []
        self.functions: list[ToolDefinition] = []
        self.model = FunctionModel(stream_function=self.answer, model_name="script")

    async def answer(
        self, messages: list[ModelMessage], info: AgentInfo
    ) -> AsyncIterator[Any]:
        self.requests.append(list(messages))
        self.settings.append(dict(info.model_settings or {}))
        self.instructions.append(info.instructions or "")
        self.functions = info.function_tools
        for step in self.answers[len(self.requests) - 1]:
            if isinstance(step, Gate):
                while not step.is_set():
                    await asyncio.sleep(0.01)
            elif isinstance(step, Exception):
                raise step
            else:
                yield step

    def shown(self, request: int = -1) -> list[tuple[str, Any]]:
        """The text and the results of functions that the model got in one request."""
        shown: list[tuple[str, Any]] = []
        for message in self.requests[request]:
            for part in message.parts:
                kind = (
                    "user"
                    if isinstance(part, UserPromptPart)
                    else "result"
                    if isinstance(part, ToolReturnPart)
                    else "assistant"
                )
                shown.append((kind, getattr(part, "content", None)))
        return shown
