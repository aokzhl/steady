"""Gives each call of a function an id that no other call of the chat has.

The id tells which call a result is of, and the client makes the ids of new tasks from it. Some providers count
the calls of each answer anew, or give two calls of one answer the same id.
"""

import re
from collections.abc import AsyncGenerator, Collection
from contextlib import asynccontextmanager
from typing import Any
from uuid import uuid4

from pydantic_ai import ModelMessage, RunContext
from pydantic_ai.models import Model, ModelRequestParameters, StreamedResponse
from pydantic_ai.models.wrapper import WrapperModel
from pydantic_ai.settings import ModelSettings

USABLE = re.compile(r"[ -~]{1,120}")
"""What the API takes as an id, with room for a number after it."""


class UniqueCalls(WrapperModel):
    """The model for one reply; `taken` are the ids that the calls of the chat have already."""

    def __init__(self, wrapped: Model, taken: Collection[str]):
        super().__init__(wrapped)
        self._taken = set(taken)

    @asynccontextmanager
    async def request_stream(
        self,
        messages: list[ModelMessage],
        model_settings: ModelSettings | None,
        model_request_parameters: ModelRequestParameters,
        run_context: RunContext[Any] | None = None,
    ) -> AsyncGenerator[StreamedResponse]:
        async with self.wrapped.request_stream(
            messages, model_settings, model_request_parameters, run_context
        ) as answer:
            self._rename_calls(answer)
            yield answer

    def _rename_calls(self, answer: StreamedResponse) -> None:
        """Every provider puts its calls together in the parts manager of the answer, piece by piece."""
        manager = answer._parts_manager
        names: dict[object, str] = {}

        def renaming(handle: Any) -> Any:
            def renamed(*, vendor_part_id: Any, tool_call_id: str | None, **more: Any):
                if tool_call_id is not None:
                    # The place in the answer tells two calls apart that have one id.
                    place = tool_call_id if vendor_part_id is None else vendor_part_id
                    if place not in names:
                        names[place] = self._unused(tool_call_id)
                    tool_call_id = names[place]
                return handle(
                    vendor_part_id=vendor_part_id, tool_call_id=tool_call_id, **more
                )

            return renamed

        for name in ("handle_tool_call_delta", "handle_tool_call_part"):
            setattr(manager, name, renaming(getattr(manager, name)))

    def _unused(self, given: str) -> str:
        if not USABLE.fullmatch(given):
            given = f"call_{uuid4().hex}"
        call_id, number = given, 1
        while call_id in self._taken:
            number += 1
            call_id = f"{given}-{number}"
        self._taken.add(call_id)
        return call_id
