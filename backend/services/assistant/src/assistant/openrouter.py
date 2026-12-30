"""Models by way of OpenRouter: https://openrouter.ai/docs/guides/routing/provider-selection"""

from collections.abc import Sequence
from contextvars import ContextVar
from decimal import Decimal
from typing import Any

import httpx2
from pydantic import SecretStr
from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.models import StreamedResponse, create_async_httpx2_client
from pydantic_ai.models.openrouter import OpenRouterModel, OpenRouterModelSettings
from pydantic_ai.providers.openrouter import OpenRouterProvider

from assistant.chat_model import ChatModel
from assistant.embedder import Embedded, EmbeddingFailed, Kind

API = "https://openrouter.ai/api/v1"
LONGEST_ANSWER = 8_000
"""In tokens. It bounds what one request can cost."""
MILLION = 1_000_000
KEEPS_NOTHING = {"zdr": True, "data_collection": "deny"}
"""The providers that keep no data. Without one that fits OpenRouter refuses the request."""
DIMENSIONS = 1024
"""Of a vector: the good models take the number, and find hardly less than with several times as many."""
EMBEDDING_TIMEOUT = 10.0


class OpenRouterBill:
    def __init__(self) -> None:
        self.cost: Decimal | None = None
        self.generation: str | None = None

    def take(self, answer: StreamedResponse) -> None:
        self.generation = answer.provider_response_id or self.generation
        # `usage.cost` may also be an estimate of Pydantic AI; this one says that OpenRouter has told its own.
        if "is_byok" in (answer.provider_details or {}):
            self.cost = answer.usage.cost

    def fail(self, error: Exception | None) -> None:
        # OpenRouter bills what it has delivered: nothing of a refusal, and nothing before its first header.
        if isinstance(error, ModelHTTPError) or self.generation is None:
            self.cost = Decimal(0)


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


def _routed_to(providers: Sequence[str] | None) -> dict[str, Any]:
    return {"only": list(providers)} if providers else {}


def openrouter_model(
    name: str,
    key: SecretStr,
    input_price: Decimal,
    output_price: Decimal,
    providers: Sequence[str] | None = None,
    thinks: bool = False,
) -> ChatModel:
    """`input_price` and `output_price` are the most that may be paid, in dollars for a million tokens.

    `providers` are the only ones that may answer; without them it is any that keeps no data.

    `thinks` lets the model think, as little as it can. Some keep it out of the answer, and what the others send
    of it the person does not see (`Replies`).
    """
    http = create_async_httpx2_client()
    http.event_hooks = {"response": [_note_generation]}
    settings = OpenRouterModelSettings(
        max_tokens=LONGEST_ANSWER,
        # Thinking is slow and paid for.
        openrouter_reasoning={"effort": "low", "exclude": True}
        if thinks
        else {"effort": "none"},
        # A second try would hide what the first one has cost. The person has «Повторить».
        max_retries=0,
        # The functions and the instructions are the same in every request and cost a tenth from the cache.
        # Providers that cache by themselves take no notice of these.
        openrouter_cache_tool_definitions=True,
        openrouter_cache_instructions=True,
        openrouter_cache_messages=True,
        openrouter_provider={
            **_routed_to(providers),
            **KEEPS_NOTHING,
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


class OpenRouterEmbedder:
    """https://openrouter.ai/docs/api/reference/embeddings"""

    def __init__(
        self,
        model: str,
        key: SecretStr,
        price: Decimal,
        providers: Sequence[str] | None = None,
    ):
        """`price` is the most that may be paid, in dollars for a million tokens."""
        self.name = f"{model}/{DIMENSIONS}"
        self._model = model
        self._key = key
        self._price = price
        self._providers = providers
        self._http = create_async_httpx2_client()

    def most(self, characters: int) -> Decimal:
        return characters * self._price / MILLION

    async def embed(self, texts: Sequence[str], kind: Kind) -> Embedded:
        request = {
            "model": self._model,
            "input": list(texts),
            "dimensions": DIMENSIONS,
            "encoding_format": "float",
            "input_type": "search_query" if kind == "question" else "search_document",
            "provider": {
                **_routed_to(self._providers),
                **KEEPS_NOTHING,
                "max_price": {"prompt": float(self._price)},
            },
        }
        try:
            response = await self._http.post(
                API + "/embeddings",
                json=request,
                headers={"Authorization": "Bearer " + self._key.get_secret_value()},
                timeout=EMBEDDING_TIMEOUT,
            )
        except httpx2.HTTPError as error:
            raise EmbeddingFailed(type(error).__name__) from error
        status = response.status_code
        if status != 200:
            # Nothing is billed for a refusal.
            is_of_text = status in (400, 413, 422)
            raise EmbeddingFailed(str(status), is_of_text=is_of_text, cost=Decimal(0))
        generation = response.headers.get("x-generation-id")
        try:
            answer = response.json()
            cost = Decimal(str(answer["usage"]["cost"]))
            by_text = {each["index"]: each["embedding"] for each in answer["data"]}
            vectors = [by_text[index] for index in range(len(texts))]
        except (ArithmeticError, KeyError, TypeError, ValueError) as error:
            # OpenRouter also answers 200 with an error of the provider inside.
            raise EmbeddingFailed("not understood") from error
        return Embedded(vectors, cost, generation)

    async def close(self) -> None:
        await self._http.aclose()
