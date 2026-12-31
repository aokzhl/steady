import hashlib
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    StringConstraints,
    model_validator,
)
from pydantic_ai import ToolCallPart, ToolReturnPart
from pydantic_ai.ui.vercel_ai.request_types import TextUIPart, UIMessage

from assistant.agent.context import ClientContext
from assistant.chats.replies import Status
from assistant.consent.service import Denial
from assistant.spending.service import Limit

ShortId = Annotated[
    str, StringConstraints(min_length=1, max_length=128, pattern=r"^[ -~]+$")
]


class HumanMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: ShortId
    text: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True,
            min_length=1,
            max_length=20_000,
            pattern=r"^[^\x00]*$",
        ),
    ]

    def for_model(self) -> UIMessage:
        return UIMessage(id=self.id, role="user", parts=[TextUIPart(text=self.text)])


class ToolResult(BaseModel):
    """What came of a function, or why it could not be carried out, such as wrong arguments."""

    model_config = ConfigDict(extra="forbid")

    tool_call_id: ShortId
    output: JsonValue = None
    error: Annotated[
        str | None,
        StringConstraints(min_length=1, max_length=20_000),
        Field(description="For the model, in place of `output`"),
    ] = None

    @model_validator(mode="after")
    def one_end(self) -> "ToolResult":
        if self.model_fields_set >= {"output", "error"} or not (
            self.model_fields_set & {"output", "error"}
        ):
            raise ValueError("Expected either an output or an error")
        return self

    def answers(self, call: ToolCallPart | ToolReturnPart) -> ToolReturnPart:
        """The result under the name of the call the model has made."""
        failed = self.error is not None
        return ToolReturnPart(
            tool_name=call.tool_name,
            content=self.error if failed else self.output,
            tool_call_id=self.tool_call_id,
            outcome="failed" if failed else "success",
        )


class ReplyRequest(BaseModel):
    """A message of the person, the results of the functions that the last reply has asked for, or both.

    There is no place for a history here: the service keeps it.
    """

    model_config = ConfigDict(extra="forbid")

    id: Annotated[
        UUID,
        Field(
            description="The id of the reply, made up by the client. "
            "A repeated request with it gets the same reply."
        ),
    ]
    message: Annotated[
        HumanMessage | None,
        Field(
            description="To retry a reply that was stopped or interrupted, "
            "send its message again under a new id of the reply."
        ),
    ] = None
    tool_results: Annotated[
        list[ToolResult] | None,
        Field(
            min_length=1,
            max_length=32,
            description="The results of the functions that the last reply has asked for: without a "
            "message, of all of them. The result of an earlier call takes the place of the one it "
            "has, as when the person has undone what they applied.",
        ),
    ] = None
    context: Annotated[
        ClientContext | None,
        Field(
            description="A repeated request may have another one: only the first counts."
        ),
    ] = None

    @model_validator(mode="after")
    def some_input(self) -> "ReplyRequest":
        if self.message is None and self.tool_results is None:
            raise ValueError("Expected a message or tool results")
        ids = [result.tool_call_id for result in self.tool_results or []]
        if len(ids) != len(set(ids)):
            raise ValueError("Expected one result of a call")
        return self

    def digest(self) -> str:
        asked = self.model_dump_json(exclude={"context"})
        return hashlib.sha256(asked.encode()).hexdigest()


Conflict = Literal[
    "reply_id_reused",
    "reply_in_progress",
    "message_already_answered",
    "tool_results_not_requested",
    "chat_deleted",
]


class ConflictDetail(BaseModel):
    detail: Conflict


class DenialDetail(BaseModel):
    detail: Denial


class LimitDetail(BaseModel):
    detail: Limit
    answers_again_at: Annotated[
        datetime, Field(description="When a message will be answered again")
    ]


class LastReply(BaseModel):
    id: UUID
    status: Status


class Chat(BaseModel):
    id: UUID
    messages: Annotated[
        list[dict[str, JsonValue]],
        Field(
            description="UIMessage[] of the AI SDK 7. A call that waits for its result is `input-available`."
        ),
    ]
    last_reply: Annotated[
        LastReply,
        Field(description="The text of a running reply comes only with its events"),
    ]


class PastChat(BaseModel):
    id: UUID
    title: Annotated[str, Field(description="The beginning of its first message")]
    last_message_at: Annotated[
        datetime, Field(description="When the person last wrote in it")
    ]


class PastChats(BaseModel):
    chats: Annotated[list[PastChat], Field(description="The last used first")]
