"""The functions that the client carries out: Electron main for the Mac (ADR-0016). The service itself has one,
in `note_search/search.py`.

To add one, write its arguments and its result in the file of its topic. The model gets its name, the text under it
and its arguments. The contract tells of it as a webhook, for the call goes from the service to the client, so the
types of the client are made of it and do not compile until the client carries it out.

A function named `propose_*` shows a card and waits for the person, and `ask_choice` waits for their next message;
any other one runs at once.
"""

from inspect import getdoc
from typing import get_type_hints

from fastapi import APIRouter
from fastapi.routing import APIRoute
from pydantic import BaseModel
from pydantic_ai import ToolDefinition

from assistant.tools import (
    catalog,
    notes,
    preferences,
    reading,
    repeats,
    screens,
    tasks,
)
from assistant.tools.notes import SEARCH_NOTES

# In the order in which the model is told of the functions.
TOPICS = (tasks, catalog, repeats, reading, notes, screens, preferences)

webhooks = APIRouter()
for topic in TOPICS:
    webhooks.include_router(topic.webhooks)


def described(route: APIRoute) -> ToolDefinition:
    arguments: type[BaseModel] = get_type_hints(route.endpoint)["arguments"]
    return ToolDefinition(
        name=route.path,
        description=getdoc(route.endpoint),
        parameters_json_schema=arguments.model_json_schema(),
    )


CLIENT_FUNCTIONS = [
    described(route)
    for topic in TOPICS
    for route in topic.webhooks.routes
    if isinstance(route, APIRoute) and route.path != SEARCH_NOTES
]
