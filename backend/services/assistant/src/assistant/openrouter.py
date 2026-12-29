"""Models by way of OpenRouter: https://openrouter.ai/docs/guides/routing/provider-selection"""

from contextvars import ContextVar
from decimal import Decimal

import httpx2
from pydantic import SecretStr
from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.models import StreamedResponse, create_async_httpx2_client
from pydantic_ai.models.openrouter import OpenRouterModel, OpenRouterModelSettings
from pydantic_ai.providers.openrouter import OpenRouterProvider

from assistant.chat_model import ChatModel

API = "https://openrouter.ai/api/v1"
LONGEST_ANSWER = 8_000
"""In tokens. It bounds what one request can cost."""
MILLION = 1_000_000


class OpenRouterBill:
    def __init__(self) -> None:
        self.cost: Decimal | None = None
        self.generation: str | None = None

    def take(self, answer: StreamedResponse) -> None:
        self.generation = answer.provider_response_id or self.generation
        # `usage.cost` may also be an estimate of Pydantic AI; this one says that OpenRouter has told its own.
        if "is_byok" in (answer.provider_details or {}):
            self.cost = answer.usage.cost

    def fail(self, error: Exception) -> None:
        refused = isinstance(error, ModelHTTPError)
        if self.generation is None and (
            refused or isinstance(_root(error), httpx2.ConnectError)
        ):
            self.cost = Decimal(0)


def _root(error: BaseException) -> BaseException:
    while error.__cause__:
        error = error.__cause__
    return error


_bill: ContextVar[OpenRouterBill | None] = ContextVar("bill", default=None)


async def _note_generation(response: httpx2.Response) -> None:
    """Its number comes before the first word, so also a request that hangs can be asked for later."""
    if bill := _bill.get():
        bill.generation = response.headers.get("x-generation-id") or bill.generation


class OpenRouterBilling:
    def __init__(
        self,
        http: httpx2.AsyncClient,
        key: SecretStr,
        input_price: Decimal,
        output_price: Decimal,
    ):
        self._http = http
        self._key = key
        self._input_price = input_price
        self._output_price = output_price

    def most(self, characters: int) -> Decimal:
        # Russian takes about a third of a token for a character, so this is well above any real cost.
        price = characters * self._input_price + LONGEST_ANSWER * self._output_price
        return price / MILLION

    def open(self) -> OpenRouterBill:
        bill = OpenRouterBill()
        _bill.set(bill)
        return bill

    async def look_up(self, generation: str) -> Decimal | None:
        try:
            response = await self._http.get(
                API + "/generation",
                params={"id": generation},
                headers={"Authorization": "Bearer " + self._key.get_secret_value()},
                timeout=10,
            )
            if response.status_code != 200:
                return None
            return Decimal(str(response.json()["data"]["total_cost"]))
        except (httpx2.HTTPError, ArithmeticError, KeyError, TypeError, ValueError):
            return None

    async def close(self) -> None:
        await self._http.aclose()


def openrouter_model(
    name: str,
    key: SecretStr,
    input_price: Decimal,
    output_price: Decimal,
) -> ChatModel:
    """`input_price` and `output_price` are the most that may be paid, in dollars for a million tokens."""
    http = create_async_httpx2_client()
    http.event_hooks = {"response": [_note_generation]}
    settings = OpenRouterModelSettings(
        max_tokens=LONGEST_ANSWER,
        # Thinking is slow and paid for. What it is worth here is for the choice of the model to tell (#342).
        thinking=False,
        # A second try would hide what the first one has cost. The person has «Повторить».
        max_retries=0,
        # Without a provider that fits all of this OpenRouter refuses the request.
        openrouter_provider={
            "zdr": True,
            "data_collection": "deny",
            "require_parameters": True,
            "max_price": {
                "prompt": float(input_price),  # ty: ignore[invalid-argument-type]
                "completion": float(output_price),  # ty: ignore[invalid-argument-type]
            },
        },
    )
    model = OpenRouterModel(
        name,
        provider=OpenRouterProvider(api_key=key, http_client=http),
        settings=settings,
    )
    return ChatModel(model, OpenRouterBilling(http, key, input_price, output_price))
