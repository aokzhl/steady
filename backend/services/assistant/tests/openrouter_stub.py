"""OpenRouter as the service sees it: the requests it got and the streams it answers with."""

import asyncio
import json
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass, field
from typing import Any

import httpx2
from script import Gate

from assistant.llm.embedder import ScriptedEmbedder

KEY = "sk-or-v1-secret"


def words(text: str) -> dict[str, Any]:
    return {"content": text}


def called(name: str, arguments: str, call_id: str) -> dict[str, Any]:
    function = {"name": name, "arguments": arguments}
    call = {"index": 0, "id": call_id, "type": "function", "function": function}
    return {"tool_calls": [call]}


@dataclass
class Answer:
    """The parts of an answer, a gate to be silent at, and what it costs; `refused` is an error in its place."""

    parts: list[Any]
    cost: float = 0.001
    refused: tuple[int, str] | None = None


@dataclass
class OpenRouter:
    answers: list[Answer] = field(default_factory=list)
    asked: list[dict[str, Any]] = field(default_factory=list)
    keys: list[str | None] = field(default_factory=list)
    generations: dict[str, float] = field(default_factory=dict)
    """What the finished requests have cost, by their numbers."""

    answered: dict[str, str] = field(default_factory=dict)
    """Which model has answered each request, or was asked first and is silent."""

    down: dict[str, int] = field(default_factory=dict)
    """The models that fail before their answer, with the status: the next one of the request answers instead."""

    takes: Gate | None = None
    """Closed, it answers no request at all."""

    def client(self) -> httpx2.AsyncClient:
        return httpx2.AsyncClient(transport=httpx2.MockTransport(self.handle))

    embeddings: list[dict[str, Any]] = field(default_factory=list)
    """The requests for vectors."""
    refuses: Callable[[list[str]], int | None] = lambda _texts: None
    """The status in place of the vectors of these texts; 0 is a lost connection."""

    embeds: Gate | None = None
    """Closed, it has got a request for vectors and does not answer it yet."""

    async def embed(self, request: httpx2.Request) -> httpx2.Response:
        asked = json.loads(request.content)
        self.embeddings.append(asked)
        while self.embeds and not self.embeds.is_set():
            await asyncio.sleep(0.01)
        status = self.refuses(asked["input"])
        if status == 0:
            raise httpx2.ConnectError("no connection")
        if status is not None:
            error = {"code": status, "message": str(asked["input"])}
            return httpx2.Response(status, json={"error": error})
        vectors = (await ScriptedEmbedder().embed(asked["input"], "text")).vectors
        data = [{"index": index, "embedding": v} for index, v in enumerate(vectors)]
        # The order is not promised.
        return httpx2.Response(200, json={"data": data[::-1], "usage": {"cost": 0.002}})

    async def handle(self, request: httpx2.Request) -> httpx2.Response:
        self.keys.append(request.headers.get("authorization"))
        if request.url.path.endswith("/embeddings"):
            return await self.embed(request)
        if request.url.path.endswith("/generation"):
            cost = self.generations.get(request.url.params["id"])
            if cost is None:
                return httpx2.Response(404, json={"error": {"code": 404}})
            data = {
                "total_cost": cost,
                "model": self.answered[request.url.params["id"]],
            }
            return httpx2.Response(200, json={"data": data})
        self.asked.append(json.loads(request.content))
        while self.takes and not self.takes.is_set():
            await asyncio.sleep(0.01)
        generation = f"gen-{len(self.asked)}"
        answer = self.answers[len(self.asked) - 1]
        asked = [self.asked[-1]["model"], *self.asked[-1].get("models", [])]
        up = [model for model in asked if model not in self.down]
        if not up:
            answer = Answer(
                [], refused=(self.down[asked[-1]], "Provider returned error")
            )
        else:
            # With the day of its release, as OpenRouter names it.
            self.answered[generation] = up[0] + "-20261214"
        if answer.refused:
            code, text = answer.refused
            return httpx2.Response(
                code, json={"error": {"code": code, "message": text}}
            )
        return httpx2.Response(
            200,
            headers={
                "content-type": "text/event-stream",
                "x-generation-id": generation,
            },
            content=self.stream(generation, answer, self.answered[generation]),
        )

    async def stream(
        self, generation: str, answer: Answer, model: str
    ) -> AsyncIterator[bytes]:
        def event(
            delta: dict[str, Any], finish: str | None = None, **more: Any
        ) -> bytes:
            choice = {"index": 0, "delta": delta, "finish_reason": finish}
            chunk = {
                "id": generation,
                "object": "chat.completion.chunk",
                "created": 1798550766,
                "model": model,
                "provider": "Stub",
                "choices": [choice],
                **more,
            }
            return f"data: {json.dumps(chunk)}\n\n".encode()

        yield b": OPENROUTER PROCESSING\n\n"
        for part in answer.parts:
            if isinstance(part, Gate):
                while not part.is_set():
                    await asyncio.sleep(0.01)
            else:
                yield event(part)
        usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
        costs = {"cost": answer.cost, "is_byok": False}
        yield event({}, "stop", usage={**usage, **costs})
        yield b"data: [DONE]\n\n"
