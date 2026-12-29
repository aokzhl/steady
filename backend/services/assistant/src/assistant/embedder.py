"""What the service needs of a model that turns texts into vectors, whoever provides it, and the one without a key."""

import hashlib
import re
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal, Protocol

Kind = Literal["question", "text"]
"""A model may treat what is asked and what is searched in ways of their own."""


@dataclass(frozen=True)
class Embedded:
    vectors: list[list[float]]
    """In the order of the texts."""
    cost: Decimal | None
    generation: str | None


class EmbeddingFailed(Exception):
    def __init__(
        self, reason: str, *, is_of_text: bool = False, cost: Decimal | None = None
    ):
        super().__init__(reason)
        self.is_of_text = is_of_text
        """Whether the texts are what is wrong, so that the same request fails again."""
        self.cost = cost
        """None when nobody knows whether it was paid for."""


class Embedder(Protocol):
    name: str
    """Only vectors under one name can be compared: it changes with all that a vector depends on."""

    def most(self, characters: int) -> Decimal | None:
        """The most dollars that texts of this length can cost; None for a free model."""
        ...

    async def embed(self, texts: Sequence[str], kind: Kind) -> Embedded: ...

    async def close(self) -> None: ...


class ScriptedEmbedder:
    """Compares the beginnings of words: for the local environment, the stand and CI, without a key.

    Of meaning it knows one thing, that ОСАГО is about insurance.
    """

    name = "scripted"
    SIZE = 512
    SAME = {"осаго": "страх", "полис": "страх"}

    def most(self, characters: int) -> Decimal | None:
        return None

    async def embed(self, texts: Sequence[str], kind: Kind) -> Embedded:
        return Embedded([self._vector(text, kind) for text in texts], None, None)

    def _vector(self, text: str, kind: Kind) -> list[float]:
        # A text without words is like nothing, but nothing alone has no direction to compare.
        vector = [0.0] * self.SIZE
        vector[0 if kind == "question" else 1] = 0.01
        for word in re.findall(r"\w{4,}", text.lower()):
            beginning = self.SAME.get(word[:5], word[:5])
            place = int.from_bytes(hashlib.sha256(beginning.encode()).digest()[:4])
            vector[2 + place % (self.SIZE - 2)] += 1.0
        return vector

    async def close(self) -> None:
        pass
