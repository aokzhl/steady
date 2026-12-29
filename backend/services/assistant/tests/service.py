"""The service on a real port, so that a test can lose a connection in the middle of a stream."""

import json
from collections.abc import Callable, Generator, Iterator
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass, field
from threading import Thread
from time import monotonic, sleep
from typing import Any
from uuid import uuid4

import httpx2
import uvicorn
from tokens import headers

from assistant.app import create_app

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
class Service:
    http: httpx2.Client
    key: Any
    shut_down: Callable[[], None]

    def chat(self, account: str | None = None, chat_id: str | None = None) -> Chat:
        return Chat(
            self.http,
            headers(self.key, sub=account or str(uuid4())),
            chat_id or str(uuid4()),
        )


@contextmanager
def running(database_url: str, key: Any) -> Generator[Callable[..., Service]]:
    with ExitStack() as services:

        def start(**options: Any) -> Service:
            server = uvicorn.Server(
                uvicorn.Config(
                    create_app(database_url, **options),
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
            return Service(http, key, shut_down)

        yield start
