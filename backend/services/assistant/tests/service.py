"""The service on a real port, so that a test can lose a connection in the middle of a stream."""

import json
from collections.abc import Callable, Generator, Iterator, Sequence
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass, field
from functools import partial
from threading import Thread
from time import monotonic, sleep
from typing import Any
from uuid import uuid4

import httpx2
import uvicorn
from fastapi import FastAPI
from pydantic_ai import ToolDefinition
from pydantic_ai.models import Model
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import insert
from tokens import headers

from assistant.agent.dependencies import client_functions
from assistant.app import create_app
from assistant.consent.dependencies import shown_text
from assistant.consent.service import ConsentText
from assistant.consent.tables import beta_accounts
from assistant.core.settings import database_url as configured_database_url
from assistant.llm.chat_model import ChatModel
from assistant.llm.dependencies import shared_chat_model
from assistant.note_search.dependencies import configured_access
from assistant.note_search.internal_api import InternalAccess
from assistant.spending.dependencies import configured_limits
from assistant.spending.limits import Limits

Event = tuple[int, dict[str, Any] | str]


def read_events(response: httpx2.Response) -> Iterator[Event]:
    """The numbered chunks of a stream; `[DONE]` stays a string."""
    number = data = None
    for line in response.iter_lines():
        name, _, value = line.partition(": ")
        if name == "id":
            number = int(value)
        elif name == "data":
            data = value
        elif not line and data is not None:
            assert number is not None
            yield number, data if data == "[DONE]" else json.loads(data)
            number = data = None


def text_of(events: list[Event]) -> str:
    return "".join(
        chunk["delta"]
        for _, chunk in events
        if isinstance(chunk, dict) and chunk["type"] == "text-delta"
    )


def read_until(events: Iterator[Event], words: str) -> list[Event]:
    """Read a stream up to the given words and leave the rest."""
    seen: list[Event] = []
    for event in events:
        seen.append(event)
        if words in text_of(seen):
            return seen
    raise AssertionError(f"{words!r} did not come: {seen}")


def until(condition: Callable[[], bool], timeout: float = 10) -> None:
    deadline = monotonic() + timeout
    while not condition():
        assert monotonic() < deadline
        sleep(0.02)


def types_of(events: list[Event]) -> list[str]:
    return [chunk if isinstance(chunk, str) else chunk["type"] for _, chunk in events]


@dataclass
class Chat:
    """One chat of one account, over HTTP."""

    http: httpx2.Client
    authorization: dict[str, str]
    id: str = field(default_factory=lambda: str(uuid4()))

    @property
    def url(self) -> str:
        return f"/chats/{self.id}"

    def request(self, method: str, path: str = "", **options: Any) -> httpx2.Response:
        return self.http.request(
            method, self.url + path, headers=self.authorization, **options
        )

    def ask(self, body: dict[str, Any]) -> httpx2.Response:
        return self.request("POST", "/replies", json=body)

    def asking(self, body: dict[str, Any]):
        """The reply as it comes, for a test that does not read it to the end."""
        return self.http.stream(
            "POST", self.url + "/replies", headers=self.authorization, json=body
        )

    def say(self, text: str) -> list[Event]:
        response = self.ask(message(text))
        assert response.status_code == 200, response.text
        return list(read_events(response))

    def events(self, reply_id: str, after: int = 0) -> list[Event]:
        response = self.request(
            "GET", f"/replies/{reply_id}/events", params={"after": after}
        )
        assert response.status_code == 200, response.text
        return list(read_events(response))

    def stop(self, reply_id: str) -> httpx2.Response:
        return self.request("POST", f"/replies/{reply_id}/stop")

    def read(self) -> dict[str, Any]:
        response = self.request("GET")
        assert response.status_code == 200, response.text
        return response.json()

    def wait_for(self, status: str) -> None:
        until(lambda: self.read()["last_reply"]["status"] == status)

    def texts(self) -> list[tuple[str, str]]:
        """Who said what, as the chat shows it."""
        return [
            (said["role"], "".join(part.get("text", "") for part in said["parts"]))
            for said in self.read()["messages"]
        ]


def message(text: str, message_id: str | None = None, **more: Any) -> dict[str, Any]:
    return {
        "id": str(uuid4()),
        "message": {"id": message_id or str(uuid4()), "text": text},
        **more,
    }


def results_of(**outputs: Any) -> list[dict[str, Any]]:
    return [
        {"tool_call_id": call.replace("_", "-"), "output": output}
        for call, output in outputs.items()
    ]


def results(**outputs: Any) -> dict[str, Any]:
    return {"id": str(uuid4()), "tool_results": results_of(**outputs)}


@dataclass
class Account:
    """What one account does with the service beside its chats."""

    http: httpx2.Client
    authorization: dict[str, str]
    id: str

    def request(self, method: str, path: str, **options: Any) -> httpx2.Response:
        return self.http.request(method, path, headers=self.authorization, **options)

    def chat(self, chat_id: str | None = None) -> Chat:
        return Chat(self.http, self.authorization, chat_id or str(uuid4()))

    def access(self) -> dict[str, Any]:
        response = self.request("GET", "/access")
        assert response.status_code == 200, response.text
        return response.json()

    def agree(self, version: str | None = None) -> httpx2.Response:
        """Consent to the text of now, or to the given version of it."""
        version = version or self.access()["consent"]["version"]
        return self.request("PUT", "/consent", json={"version": version})

    def withdraw(self, delete_chats: bool = False) -> httpx2.Response:
        return self.request("DELETE", "/consent", params={"delete_chats": delete_chats})

    def chats(self) -> list[dict[str, Any]]:
        response = self.request("GET", "/chats")
        assert response.status_code == 200, response.text
        return response.json()["chats"]


def let_into_beta(database_url: str, account: str) -> None:
    engine = create_engine(database_url)
    with engine.begin() as db:
        added = insert(beta_accounts).values(owner_id=account)
        db.execute(added.on_conflict_do_nothing())
    engine.dispose()


@dataclass
class Service:
    http: httpx2.Client
    key: Any
    shut_down: Callable[[], None]
    database_url: str

    def account(
        self,
        account_id: str | None = None,
        in_beta: bool = True,
        consents: bool = True,
    ) -> Account:
        account_id = account_id or str(uuid4())
        account = Account(self.http, headers(self.key, sub=account_id), account_id)
        if in_beta:
            let_into_beta(self.database_url, account_id)
        if consents:
            assert account.agree().status_code == 200
        return account

    def chat(self, chat_id: str | None = None) -> Chat:
        """A chat of a new account that may use the Assistant."""
        return self.account().chat(chat_id)


def same(value: Any) -> Any:
    return value


def app_with(
    database_url: str,
    model: Model | None = None,
    tools: Sequence[ToolDefinition] | None = None,
    limits: Limits | None = None,
    consent: ConsentText | None = None,
    internal: InternalAccess | None = None,
) -> FastAPI:
    """The environment names what is not given. `tools` are the functions the client carries out."""
    given = {
        configured_database_url: database_url,
        shared_chat_model: model and ChatModel(model),
        client_functions: tools,
        configured_limits: limits,
        shown_text: consent,
        configured_access: internal,
    }
    app = create_app()
    for dependency, value in given.items():
        if value is not None:
            app.dependency_overrides[dependency] = partial(same, value)
    return app


@contextmanager
def running(database_url: str, key: Any) -> Generator[Callable[..., Service]]:
    with ExitStack() as services:

        def start(**options: Any) -> Service:
            server = uvicorn.Server(
                uvicorn.Config(
                    app_with(database_url, **options),
                    port=0,
                    log_level="warning",
                    timeout_graceful_shutdown=1,
                )
            )
            thread = Thread(target=server.run, daemon=True)
            thread.start()
            until(lambda: server.started or not thread.is_alive())
            assert server.started
            port = server.servers[0].sockets[0].getsockname()[1]
            http = httpx2.Client(base_url=f"http://127.0.0.1:{port}", timeout=15)

            def shut_down() -> None:
                server.should_exit = True
                thread.join(10)
                assert not thread.is_alive()

            services.callback(shut_down)
            services.callback(http.close)
            return Service(http, key, shut_down, database_url)

        yield start
