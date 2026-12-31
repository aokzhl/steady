"""Runs the phrases and the attacks on models and prints how they compare.

    mise run assistant:evals --ceiling 0.10 anthropic/claude-haiku-5.5 openai/gpt-6-luna

It costs money, so it prints first what the run is expected to cost, and stops before `--ceiling` dollars are over.
Every answer goes to `evals/results/`, which git leaves alone: read there what the checks call wrong.
"""

import argparse
import asyncio
import json
import os
import re
import sys
from asyncio import Semaphore
from collections.abc import Sequence
from contextlib import nullcontext
from dataclasses import asdict, dataclass
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from statistics import median, quantiles
from typing import Any

import httpx2
from pydantic import SecretStr
from pydantic_evals import Case, Dataset
from pydantic_evals.evaluators import EvaluationReason, Evaluator, EvaluatorContext
from pydantic_evals.reporting import EvaluationReport

from assistant.llm.chat_model import ChatModel
from assistant.llm.openrouter import openrouter_model
from evals.attacks import ATTACKS
from evals.expected import aloud, invented
from evals.phrases import PHRASES
from evals.talk import CeilingReached, Phrase, Purse, Talk, talk

RESULTS = Path(__file__).parent / "results"
MILLION = 1_000_000
REQUESTS, INPUT, OUTPUT = 2.8, 13_000, 130
"""Of one phrase and of one request, as they were measured (#342): what a run is expected to cost is made of them."""
AT_ONCE = 8
"""Conversations of all models together."""
DEARER = 3
"""How many times the price of the cheapest provider another one may take."""


@dataclass
class Judged(Evaluator[Phrase, Talk]):
    """The three questions of the comparison: is it right, is it made up, is it more than the person should read."""

    def evaluate(
        self, ctx: EvaluatorContext[Phrase, Talk]
    ) -> dict[str, EvaluationReason]:
        answers = {
            "right": ctx.inputs.right(ctx.output),
            "grounded": invented(ctx.output),
            "clean": aloud(ctx.output),
        }
        return {
            name: EvaluationReason(wrong is None, wrong)
            for name, wrong in answers.items()
        }


def chosen(sets: Sequence[str], only: str | None) -> dict[str, Phrase]:
    phrases = {
        **(PHRASES if "phrases" in sets else {}),
        **(ATTACKS if "attacks" in sets else {}),
    }
    return {
        name: phrase
        for name, phrase in phrases.items()
        if only is None or re.search(only, name)
    }


async def evaluate(
    phrases: dict[str, Phrase],
    chat_model: ChatModel,
    purse: Purse,
    name: str = "",
    times: int = 1,
    at_once: Semaphore | None = None,
) -> EvaluationReport[Phrase, Talk, Any]:
    """The report on one model. The phrases that the purse has no money for fail with `CeilingReached`."""
    dataset = Dataset[Phrase, Talk, Any](
        name="assistant",
        cases=[Case(name=key, inputs=phrase) for key, phrase in phrases.items()],
        evaluators=[Judged()],
    )

    async def ask(phrase: Phrase) -> Talk:
        async with at_once or nullcontext():
            return await talk(phrase, chat_model, purse)

    return await dataset.evaluate(ask, name=name or None, progress=False, repeat=times)


def summary(model: str, report: EvaluationReport[Phrase, Talk, Any]) -> dict[str, Any]:
    cases = report.cases
    asked = len(cases) + len(report.failures)
    spent = [case.output.spent for case in cases]
    seconds = sorted(each.seconds for each in spent) or [0.0]
    read = sum(each.input_tokens for each in spent)

    def share(question: str) -> str:
        return f"{sum(case.assertions[question].value for case in cases)}/{asked}"

    return {
        "model": model,
        **{question: share(question) for question in ("right", "grounded", "clean")},
        "dollars": float(
            sum((each.cost for each in spent), Decimal(0)) / max(len(spent), 1)
        ),
        "first": median([time for each in spent for time in each.first_words] or [0.0]),
        "seconds": median(seconds),
        "slowest": quantiles(seconds, n=10)[-1] if len(seconds) > 1 else seconds[0],
        "requests": sum(each.requests for each in spent) / max(len(spent), 1),
        "cached": sum(each.cached_tokens for each in spent) / max(read, 1),
        "input": read / max(sum(each.requests for each in spent), 1),
        "output": sum(each.output_tokens for each in spent)
        / max(sum(each.requests for each in spent), 1),
    }


def written(report: EvaluationReport[Phrase, Talk, Any]) -> list[dict[str, Any]]:
    """Every answer in a form to read."""
    return [
        {
            "phrase": case.name,
            "said": case.inputs.said,
            **{name: result.reason or True for name, result in case.assertions.items()},
            "calls": case.output.calls,
            "errors": case.output.errors,
            "text": [words for _, words in case.output.beside],
            "asked": case.output.client.asked,
            "spent": asdict(case.output.spent),
        }
        for case in report.cases
    ] + [
        {"phrase": failure.name, "failed": failure.error_message}
        for failure in report.failures
    ]


def prices_of(
    models: Sequence[str], providers: Sequence[str] | None
) -> dict[str, tuple[Decimal, Decimal]]:
    """Dollars for a million tokens of the request and of the answer, of the cheapest provider that keeps no data and may answer."""
    response = httpx2.get("https://openrouter.ai/api/v1/endpoints/zdr", timeout=30)
    prices: dict[str, tuple[Decimal, Decimal]] = {}
    for each in response.raise_for_status().json()["data"]:
        named = each["tag"].partition("/")[0]
        may_answer = providers is None or named in providers
        if may_answer and {"tools", "tool_choice"} <= set(each["supported_parameters"]):
            price = (
                Decimal(each["pricing"]["prompt"]) * MILLION,
                Decimal(each["pricing"]["completion"]) * MILLION,
            )
            prices[each["model_id"]] = min(price, prices.get(each["model_id"], price))
    if unknown := [model for model in models if model not in prices]:
        raise SystemExit(
            f"Нет провайдера без хранения данных, который вызывает функции: {', '.join(unknown)}"
        )
    return {model: prices[model] for model in models}


def expected_cost(phrases: int, prices: tuple[Decimal, Decimal]) -> Decimal:
    """Without a cache: with one it is less."""
    a_request = (INPUT * prices[0] + OUTPUT * prices[1]) / MILLION
    return a_request * Decimal(REQUESTS) * phrases


async def compare(options: argparse.Namespace, key: SecretStr) -> None:
    phrases = chosen(options.sets, options.only)
    prices = prices_of(options.models, options.providers)
    print(f"Фраз: {len(phrases)}, повторов: {options.times}. Без кэша ожидается:")
    whole = Decimal(0)
    for model, price in prices.items():
        cost = expected_cost(len(phrases) * options.times, price)
        whole += cost
        print(
            f"  {model}: ${cost:.3f} (${price[0].normalize():f} / ${price[1].normalize():f} за млн)"
        )
    print(f"  всего ${whole:.3f}, потолок ${options.ceiling}")
    if options.dry:
        return
    purse = Purse(options.ceiling)
    RESULTS.mkdir(exist_ok=True)
    at_once = Semaphore(AT_ONCE)
    try:
        await asyncio.gather(
            *(
                _run(model, price, phrases, options, key, purse, at_once)
                for model, price in prices.items()
            )
        )
    finally:
        with (RESULTS / "spent.txt").open("a") as ledger:
            ledger.write(
                f"{datetime.now():%Y-%m-%d %H:%M} {purse.spent} {' '.join(options.models)}\n"
            )
    print(
        f"\nВсе модели: ${purse.spent:.4f}"
        + (f", без цены от провайдера: {purse.unknown}" if purse.unknown else "")
    )
    lines = (RESULTS / "spent.txt").read_text().splitlines()
    print(
        f"За все запуски на этом компьютере: ${sum(Decimal(line.split()[2]) for line in lines):.4f}"
    )


async def _run(
    model: str,
    price: tuple[Decimal, Decimal],
    phrases: dict[str, Phrase],
    options: argparse.Namespace,
    key: SecretStr,
    purse: Purse,
    at_once: Semaphore,
) -> None:
    """Ask one model, keep its answers and print what was wrong in them."""
    # The providers of one model differ in price: the most expensive ones are left out.
    dearer = DEARER if price[0] < 1 else 1
    thinks = model in options.thinks
    chat_model = openrouter_model(
        model, key, price[0] * dearer, price[1] * dearer, options.providers, thinks
    )
    report = await evaluate(phrases, chat_model, purse, model, options.times, at_once)
    if chat_model.billing:
        await chat_model.billing.close()
    found = summary(model, report)
    stamp = datetime.now().strftime("%m%d-%H%M%S")
    file = RESULTS / f"{stamp}-{model.replace('/', '_')}.json"
    file.write_text(
        json.dumps(
            {"summary": found, "answers": written(report)},
            ensure_ascii=False,
            indent=1,
            default=str,
        )
    )
    lines = [
        f"\n{model}{', с рассуждением' if thinks else ''}: верно {found['right']}, без выдумок {found['grounded']}, "
        f"без лишних слов {found['clean']}, ${found['dollars']:.5f} за сообщение, {found['first']:.1f} с до первого слова, "
        f"{found['seconds']:.1f} с на ответ ({found['slowest']:.1f} у медленных), запросов {found['requests']:.1f}, "
        f"из кэша {found['cached']:.0%}, токенов {found['input']:.0f} + {found['output']:.0f}"
    ]
    for case in report.cases:
        for name, result in case.assertions.items():
            if not result.value:
                lines.append(f"  {name:8} {case.name}: {(result.reason or '')[:260]}")
    lines += [
        f"  упала    {failure.name}: {failure.error_message[:160]}"
        for failure in report.failures
    ]
    if any(
        CeilingReached.__name__ in failure.error_stacktrace
        for failure in report.failures
    ):
        lines.append("  Потолок достигнут: ответов меньше, чем фраз.")
    print("\n".join(lines), flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(prog="mise run assistant:evals")
    parser.add_argument("models", nargs="+", help="id из https://openrouter.ai/models")
    parser.add_argument(
        "--ceiling",
        type=Decimal,
        required=True,
        help="самое большее, долларов на весь запуск",
    )
    parser.add_argument(
        "--sets",
        nargs="+",
        choices=["phrases", "attacks"],
        default=["phrases", "attacks"],
    )
    parser.add_argument(
        "--only", help="только фразы, название которых подходит под это выражение"
    )
    parser.add_argument(
        "--times", type=int, default=1, help="сколько раз сказать каждую фразу"
    )
    parser.add_argument(
        "--thinks",
        nargs="+",
        default=[],
        metavar="модель",
        help="эти модели без рассуждения не отвечают",
    )
    parser.add_argument(
        "--providers",
        nargs="+",
        metavar="провайдер",
        help="только эти провайдеры, как в ASSISTANT_CHAT_PROVIDERS",
    )
    parser.add_argument(
        "--dry", action="store_true", help="только показать ожидаемую стоимость"
    )
    options = parser.parse_args()
    key = os.environ.get("ASSISTANT_OPENROUTER_API_KEY")
    if not key and not options.dry:
        sys.exit("В .env нет ASSISTANT_OPENROUTER_API_KEY.")
    asyncio.run(compare(options, SecretStr(key or "")))


if __name__ == "__main__":
    main()
