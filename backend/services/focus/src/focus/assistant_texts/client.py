"""The requests to the internal API of the Assistant (docs/assistant.md)."""

import json
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener

from focus.core.http import NoRedirect

TIMEOUT = 10.0


@dataclass(frozen=True)
class AssistantAddress:
    url: str
    secret: str


def assistant_from(environ: Mapping[str, str]) -> AssistantAddress | None:
    """None without both variables: the Assistant is not there."""
    url, secret = (
        environ.get("FOCUS_ASSISTANT_URL"),
        environ.get("FOCUS_ASSISTANT_SECRET"),
    )
    return AssistantAddress(url.rstrip("/"), secret) if url and secret else None


class AssistantAway(Exception):
    """The Assistant did not take a request. The texts wait."""


class AssistantClient:
    def __init__(self, assistant: AssistantAddress):
        self._assistant = assistant
        self._http = build_opener(NoRedirect())

    def ask(self, method: str, path: str, body: Any = None) -> Any:
        """The answer of the Assistant, empty for one without words; None for a `POST` to an
        index it does not know."""
        request = Request(self._assistant.url + path, method=method)
        request.add_header("Authorization", "Bearer " + self._assistant.secret)
        if body is not None:
            request.add_header("Content-Type", "application/json")
            request.data = json.dumps(body, ensure_ascii=False).encode()
        try:
            with self._http.open(request, timeout=TIMEOUT) as response:
                return json.loads(response.read() or b"{}")
        except HTTPError as error:
            with error:
                if error.code == 404 and method == "POST":
                    return None
            raise AssistantAway(str(error.code)) from error
        except (URLError, OSError, ValueError) as error:
            raise AssistantAway(type(error).__name__) from error
