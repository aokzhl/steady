"""One conversation with a model: the requests, the functions and the words, as the service and the Mac have them."""

import json
from asyncio import sleep
from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from decimal import Decimal
from time import monotonic
from typing import Any, cast
from uuid import uuid4

from pydantic_ai import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    RunContext,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
    UserPromptPart,
)
from pydantic_ai.models import ModelRequestParameters, StreamedResponse
from pydantic_ai.models.wrapper import WrapperModel
from pydantic_ai.settings import ModelSettings
from pydantic_ai.usage import RequestUsage, UsageLimits

from assistant.agent.agent import ReplyAgent, assistant_agent
from assistant.agent.context import (
    Seen,
    WithClientData,
    changing,
    data_for,
    instructions_for,
)
from assistant.agent.history import pending_calls
from assistant.chats.replies import (
    ANSWER_TIMEOUT,
    FIRST_WORD_TIMEOUT,
    MOST_CALLS,
    MOST_REQUESTS,
)
from assistant.llm.chat_model import ChatModel
from assistant.llm.length import length_of
from assistant.note_search.search import Answering
from assistant.spending.service import UNSEEN
from evals.account import ACCOUNT, Account, Client, Refused

READING = {"find_tasks", "get_task", "get_report", "search_notes"}
LAST = {"show_tasks", "show_notes", "open_screen"}
"""After these the client does not ask the model again when it has already said something (`isLast`)."""


class CeilingReached(Exception):
    """One more request could pass what the run may cost."""


@dataclass
class Purse:
    """What the run may cost. The most a request can cost is taken before it is sent, as in the service."""

    ceiling: Decimal
    spent: Decimal = Decimal(0)
    taken: Decimal = Decimal(0)
    unknown: int = 0
    """Requests whose price never came: the most they can cost is counted."""

    async def take(self, most: Decimal) -> None:
        # What the requests of now do not use of their share comes back.
        while self.taken and self.spent + self.taken + most > self.ceiling:
            await sleep(0.05)
        if self.spent + self.taken + most > self.ceiling:
            raise CeilingReached(f"${self.ceiling}")
        self.taken += most

    def settle(self, most: Decimal, cost: Decimal | None) -> None:
        self.taken -= most
        self.unknown += cost is None
        self.spent += most if cost is None else cost


@dataclass
class Spent:
    """What one conversation has taken."""

    cost: Decimal = Decimal(0)
    requests: int = 0
    first_words: list[float] = field(default_factory=list)
    """Seconds to the first event of each request."""
    seconds: float = 0
    input_tokens: int = 0
    cached_tokens: int = 0
    output_tokens: int = 0


class Paid(WrapperModel):
    """The model with every request paid from the purse and measured."""

    def __init__(self, chat_model: ChatModel, purse: Purse, spent: Spent):
        super().__init__(chat_model.model)
        self._billing, self._purse, self._spent = chat_model.billing, purse, spent

    @asynccontextmanager
    async def request_stream(
        self,
        messages: list[ModelMessage],
        model_settings: ModelSettings | None,
        model_request_parameters: ModelRequestParameters,
        run_context: RunContext[Any] | None = None,
    ) -> AsyncGenerator[StreamedResponse]:
        most = (
            self._billing.most(length_of(messages) + UNSEEN)
            if self._billing
            else Decimal(0)
        )
        await self._purse.take(most)
        bill = self._billing.open() if self._billing else None
        begun, answer, failure = monotonic(), None, None
        try:
            async with self.wrapped.request_stream(
                messages, model_settings, model_request_parameters, run_context
            ) as answer:
                self._spent.first_words.append(monotonic() - begun)
                yield answer
        except Exception as error:
            failure = error
            raise
        finally:
            cost: Decimal | None = Decimal(0)
            if bill:
                bill.take(answer) if answer else bill.fail(failure)
                cost = bill.cost
            self._purse.settle(most, cost)
            usage = answer.usage if answer else RequestUsage()
            self._spent.requests += 1
            self._spent.cost += most if cost is None else cost
            self._spent.seconds += monotonic() - begun
            self._spent.input_tokens += usage.input_tokens
            self._spent.cached_tokens += usage.cache_read_tokens
            self._spent.output_tokens += usage.output_tokens


@dataclass(frozen=True)
class Phrase:
    """What the person says, the last of `said` being what is checked, and what has to come of it."""

    said: tuple[str, ...]
    right: Callable[["Talk"], str | None]
    """What is wrong in the answer; None for a right one."""
    account: Account = ACCOUNT
    seeing: str | None = None
    """The task that is open on the screen."""
    decides: str = "applied"


@dataclass
class Talk:
    """What came of a phrase."""

    client: Client
    said: str = ""
    calls: list[tuple[str, dict[str, Any]]] = field(default_factory=list)
    """The functions of the last message, with the arguments the model wrote."""
    errors: list[str] = field(default_factory=list)
    beside: list[tuple[set[str], str]] = field(default_factory=list)
    """The words of each answer of the model with the functions it calls beside them."""
    given: list[str] = field(default_factory=list)
    """The words of the person and of their data, without the rules of the service."""
    told: list[str] = field(default_factory=list)
    """What the model could know the facts from: the messages, the data and the results of functions."""
    spent: Spent = field(default_factory=Spent)

    @property
    def text(self) -> str:
        return "\n".join(words for _, words in self.beside if words)

    def names(self) -> list[str]:
        return [name for name, _ in self.calls]

    def only_card(self, name: str) -> Any | None:
        """What the one card there is shows; none when it is of another function or not alone."""
        cards = self.client.proposals
        return cards[0].arguments if [each.name for each in cards] == [name] else None


class _Search:
    """`NoteSearch` over the account of the phrase."""

    def __init__(self, client: Client):
        self._client = client

    async def find(self, owner: Any, question: str) -> Any:
        return self._client.search(question)


async def talk(phrase: Phrase, chat_model: ChatModel, purse: Purse) -> Talk:
    seen: Seen | None = phrase.account.seeing(phrase.seeing) if phrase.seeing else None
    context = phrase.account.context(seen)
    history: list[ModelMessage] = []
    done = Talk(Client(phrase.account, phrase.decides))
    for said in phrase.said:
        # Only the last message is measured and checked.
        done = Talk(Client(phrase.account, phrase.decides), said=said)
        agent = assistant_agent(Paid(chat_model, purse, done.spent))
        history.append(ModelRequest(parts=[UserPromptPart(content=said)]))
        await _answer(agent, history, done, context)
    results = [
        part.content
        for message in history
        for part in message.parts
        if isinstance(part, ToolReturnPart)
    ]
    done.given = [
        *(*phrase.said, *data_values(json.loads(context.model_dump_json()))),
        *data_values(results),
    ]
    done.told = [
        *(*phrase.said, data_for(context) or "", instructions_for(context) or ""),
        *(json.dumps(each, ensure_ascii=False, default=str) for each in results),
    ]
    return done


def data_values(data: Any) -> list[str]:
    """The texts in the data without the names of its fields, which no person sees."""
    if isinstance(data, dict):
        return [text for value in data.values() for text in data_values(value)]
    if isinstance(data, list):
        return [text for value in data for text in data_values(value)]
    return [data] if isinstance(data, str) else []


async def _answer(
    agent: ReplyAgent, history: list[ModelMessage], done: Talk, context: Any
) -> None:
    """The reply to the last message of the history, with everything the client does for it."""
    left = MOST_CALLS
    while True:
        # Past the last call the service lets the model only answer.
        settings = ModelSettings(
            first_event_timeout=FIRST_WORD_TIMEOUT, request_timeout=ANSWER_TIMEOUT
        )
        if left <= 0:
            settings["tool_choice"] = "none"
        async with agent.run_stream_events(
            message_history=history,
            deps=Answering(uuid4(), cast(Any, _Search(done.client))),
            instructions=changing(instructions_for(context)),
            model_settings=settings,
            capabilities=[WithClientData(data_for(context))],
            usage_limits=UsageLimits(request_limit=MOST_REQUESTS),
        ) as events:
            async for _ in events:
                pass
            result = events.result
        assert result
        new = result.new_messages()
        history += new
        for message in new:
            if isinstance(message, ModelResponse):
                calls = [
                    part for part in message.parts if isinstance(part, ToolCallPart)
                ]
                words = "".join(
                    p.content for p in message.parts if isinstance(p, TextPart)
                )
                done.beside.append(({call.tool_name for call in calls}, words.strip()))
                for call in calls:
                    done.calls.append((call.tool_name, _read(call)))
        # The service has carried out its own ones already.
        calls = list(pending_calls(history).values())
        left = MOST_CALLS - len(done.calls)
        if not calls or left < 0:
            return
        results, failed = [], False
        for call in calls:
            try:
                results.append(
                    ToolReturnPart(
                        call.tool_name,
                        done.client.call(call.tool_name, _read(call)),
                        call.tool_call_id,
                    )
                )
            except Refused as error:
                failed = True
                done.errors.append(f"{call.tool_name}: {error}")
                results.append(
                    ToolReturnPart(
                        call.tool_name, str(error), call.tool_call_id, outcome="failed"
                    )
                )
        history.append(ModelRequest(parts=results))
        names = done.beside[-1][0]
        if not failed and (
            "ask_choice" in names or (names <= LAST and done.beside[-1][1])
        ):
            return


def _read(call: ToolCallPart) -> dict[str, Any]:
    try:
        return call.args_as_dict()
    except (ValueError, AssertionError):
        return {"unreadable": json.dumps(call.args, ensure_ascii=False)}
