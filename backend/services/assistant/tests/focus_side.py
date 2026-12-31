"""What Focus does with the service: it hands over the texts of the tasks."""

from dataclasses import dataclass
from socket import socket
from typing import Any
from uuid import uuid4

import httpx2
from pydantic import SecretStr

from assistant.note_search.internal_api import InternalAccess

SECRET = "the secret of both"


def internal_access() -> InternalAccess:
    with socket() as free:
        free.bind(("127.0.0.1", 0))
        return InternalAccess("127.0.0.1", free.getsockname()[1], SecretStr(SECRET))


def text(
    title: str | None, note: str | None = None, change: int = 1, task: str | None = None
) -> dict[str, Any]:
    return {
        "task_id": task or str(uuid4()),
        "change": change,
        "title": title,
        "note": note,
    }


@dataclass
class FocusSide:
    access: InternalAccess
    secret: str = SECRET

    def request(self, method: str, path: str, **options: Any) -> httpx2.Response:
        return httpx2.request(
            method,
            f"http://127.0.0.1:{self.access.port}{path}",
            headers={"Authorization": f"Bearer {self.secret}"},
            **options,
        )

    def is_open(self) -> bool:
        try:
            return self.request("GET", "/text-indexes").status_code == 200
        except httpx2.ConnectError:
            return False

    def index_of(self, account: str) -> int | None:
        response = self.request("GET", "/text-indexes")
        assert response.status_code == 200, response.text
        found = [
            index["id"]
            for index in response.json()["indexes"]
            if index["owner_id"] == account
        ]
        return found[0] if found else None

    def send(self, index: int, *texts: dict[str, Any]) -> int:
        path = f"/text-indexes/{index}/texts"
        return self.request("POST", path, json={"texts": texts}).status_code

    def give(self, account: str, *texts: dict[str, Any]) -> None:
        index = self.index_of(account)
        assert index is not None
        assert self.send(index, *texts) == 204
