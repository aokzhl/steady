from collections.abc import Sequence
from typing import Annotated

from fastapi import Depends
from pydantic_ai import ToolDefinition

from assistant.agent.agent import ReplyAgent, assistant_agent
from assistant.llm.dependencies import ConfiguredChatModel
from assistant.tools.registry import CLIENT_FUNCTIONS


def client_functions() -> Sequence[ToolDefinition]:
    """A dependency of its own, so that a test can give the model others."""
    return CLIENT_FUNCTIONS


def shared_agent(
    chat_model: ConfiguredChatModel,
    tools: Annotated[
        Sequence[ToolDefinition], Depends(client_functions, scope="lifespan")
    ],
) -> ReplyAgent:
    return assistant_agent(chat_model.model, tools)


SharedAgent = Annotated[ReplyAgent, Depends(shared_agent, scope="lifespan")]
