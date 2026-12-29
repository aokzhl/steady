"""What the service needs of the model of the chat, whoever provides it."""

from decimal import Decimal
from typing import Protocol

from pydantic_ai.models import Model, StreamedResponse


class Bill(Protocol):
    """What one request costs, as far as its provider has told so."""

    cost: Decimal | None
    generation: str | None
    """The number to ask the provider for the cost by, when the answer broke off before it came."""

    def take(self, answer: StreamedResponse) -> None:
        """Read the answer as far as it has come."""
        ...

    def fail(self, error: Exception | None) -> None:
        """There is no answer: it was refused, or nobody waited for it any longer."""
        ...


class Billing(Protocol):
    """The money side of a provider. A model without one costs nothing."""

    def most(self, characters: int) -> Decimal:
        """The most dollars that a request of this length can cost."""
        ...

    def open(self) -> Bill:
        """The bill of the request that the same task sends next."""
        ...

    async def look_up(self, generation: str) -> Decimal | None:
        """What a request that broke off has cost; none while the provider does not know it."""
        ...

    async def close(self) -> None: ...


class ChatModel:
    def __init__(self, model: Model, billing: Billing | None = None):
        self.model = model
        self.billing = billing
