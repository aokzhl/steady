"""The model with its functions and the instructions that are the same for everybody.

What differs from one request to the next comes after them (`context.py`), so that a provider that caches the
beginning of a request takes the long part of it at a tenth of the price.
"""

from collections.abc import Sequence

from pydantic_ai import Agent, DeferredToolRequests, ExternalToolset, ToolDefinition
from pydantic_ai.models import Model

from assistant.agent.instructions import ROLE
from assistant.note_search.search import Answering, note_functions
from assistant.tools.registry import CLIENT_FUNCTIONS

ReplyAgent = Agent[Answering, str | DeferredToolRequests]


def assistant_agent(
    model: Model, tools: Sequence[ToolDefinition] = CLIENT_FUNCTIONS
) -> ReplyAgent:
    """`tools` are the functions the client carries out: a reply ends on a call of one."""
    return Agent(
        model,
        deps_type=Answering,
        output_type=[str, DeferredToolRequests],
        instructions=ROLE,
        toolsets=[ExternalToolset(list(tools)), note_functions()],
    )
