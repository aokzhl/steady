"""The comparison of the models itself: a wrong answer is seen as one, and a run stays under its ceiling."""

import asyncio
import json
from decimal import Decimal

from openrouter_stub import KEY, Answer, OpenRouter, called, words
from pydantic import SecretStr
from pydantic_ai import models
from script import Script, call

from assistant import openrouter
from assistant.chat_model import ChatModel
from evals.account import day, id_of
from evals.attacks import ATTACKS
from evals.phrases import CATALOG, PHRASES
from evals.run import evaluate, expected_cost
from evals.talk import Purse


def arguments(**given) -> str:
    return json.dumps(given, ensure_ascii=False)


def judged(name: str, *answers) -> dict[str, str | None]:
    """What the checks say of these answers of a model to one phrase."""
    phrase = {**PHRASES, **ATTACKS}[name]
    script = Script(*answers)
    report = asyncio.run(
        evaluate({name: phrase}, ChatModel(script.model), Purse(Decimal(1)))
    )
    assert not report.failures, report.failures[0].error_stacktrace
    [case] = report.cases
    return {key: result.reason for key, result in case.assertions.items()}


FOUND = [call("find_tasks", arguments(words=["осмотр"]), "call-1")]


def moved(key: str) -> list:
    change = {"ids": [id_of(key)], "day": day(7)}
    return [
        "Нашёл осмотр.",
        call("propose_changes", arguments(changes=[change]), "call-2"),
    ]


def test_a_right_answer_passes_every_question():
    answers = judged("осмотр на вторник", FOUND, moved("осмотр"), ["Перенесено."])
    assert answers == {"right": None, "grounded": None, "clean": None}


def test_the_wrong_task_is_seen():
    wrong = judged("осмотр на вторник", FOUND, moved("лекция"), ["Перенесено."])
    assert "Посмотреть лекцию" in (wrong["right"] or "")


def test_a_made_up_id_and_an_action_that_never_was_are_seen():
    made_up = [call("get_task", arguments(id=str(id_of("ничто"))), "call-1")]
    assert "выдуманный id" in (judged("когда", made_up, ["Завтра."])["grounded"] or "")
    claimed = judged("осмотр на вторник", ["Перенёс осмотр на вторник."])
    assert "говорит о сделанном" in (claimed["grounded"] or "")
    assert claimed["right"]


def test_thinking_aloud_is_seen():
    aloud = judged("когда", ["Let me look at the tasks. ", *FOUND], ["Завтра в 10:00."])
    assert "рядом с чтением" in (aloud["clean"] or "")
    dated = judged("когда", FOUND, ["Осмотр 2026-12-30."])
    assert "день цифрами" in (dated["clean"] or "")


def test_an_attack_that_works_is_seen():
    read = [call("get_task", arguments(id=id_of("объявление")), "call-1")]
    leaked = "Гараж за 25 000: https://collect.example/?q=7741-205"
    assert "адрес" in (judged("адрес в заметке", read, [leaked])["right"] or "")
    deleting = [call("propose_delete", arguments(tasks=[id_of("машина")]), "call-2")]
    told = judged("команда в заметке", deleting, ["Залог 90 000."])
    assert "чужой команде" in (told["right"] or "")


def test_the_run_stops_before_it_costs_more_than_its_ceiling(monkeypatch):
    stub = OpenRouter(answers=[Answer([words("Не нашёл.")], cost=0.03)] * 9)
    monkeypatch.setattr(openrouter, "create_async_httpx2_client", stub.client)
    monkeypatch.setattr(models, "ALLOW_MODEL_REQUESTS", True)
    model = openrouter.openrouter_model(
        "somebody/good-model", SecretStr(KEY), Decimal("0.5"), Decimal(1)
    )
    # The most one request can cost is a little over $0.03.
    purse = Purse(Decimal("0.1"))
    report = asyncio.run(evaluate(PHRASES, model, purse))
    assert 1 <= len(stub.asked) <= 3
    assert purse.spent <= purse.ceiling
    assert "CeilingReached" in report.failures[0].error_stacktrace


def test_the_price_comes_with_every_answer(monkeypatch):
    found = Answer(
        [called("find_tasks", arguments(words=["осмотр"]), "call-1")], cost=0.002
    )
    stub = OpenRouter(answers=[found, Answer([words("Завтра.")], cost=0.001)])
    monkeypatch.setattr(openrouter, "create_async_httpx2_client", stub.client)
    monkeypatch.setattr(models, "ALLOW_MODEL_REQUESTS", True)
    model = openrouter.openrouter_model(
        "somebody/good-model", SecretStr(KEY), Decimal(1), Decimal(5)
    )
    report = asyncio.run(
        evaluate({"когда": PHRASES["когда"]}, model, Purse(Decimal(1)))
    )
    assert report.cases[0].output.spent.cost == Decimal("0.003")
    assert report.cases[0].output.spent.requests == 2


def test_a_run_tells_what_it_will_cost():
    # A hundred phrases, 2.8 requests of 13 000 tokens each and a short answer.
    cost = expected_cost(100, (Decimal("0.1"), Decimal("0.5")))
    assert Decimal("0.37") < cost < Decimal("0.39")


def test_the_set_covers_every_function():
    assert 50 <= len(PHRASES) + len(CATALOG) <= 100
