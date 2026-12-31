"""The requests to a real model, with OpenRouter replaced below the HTTP client."""

import logging

import pytest
from fastapi.testclient import TestClient
from openrouter_stub import KEY, Answer, called, words
from pydantic_ai import ToolDefinition
from script import Gate
from service import (
    message,
    read_events,
    read_until,
    results,
    text_of,
    types_of,
    until,
)
from test_functions import CONTEXT

from assistant import expenses
from assistant.app import create_app
from assistant.chats import replies

FIND_TASKS = ToolDefinition(
    name="find_tasks", parameters_json_schema={"type": "object"}
)


@pytest.fixture
def expenses_of(capsys):
    """What the owner of the service sees of the month, without its limit."""

    def read() -> str:
        capsys.readouterr()
        expenses.main()
        return capsys.readouterr().out.split("\n", 1)[1]

    return read


def test_the_setting_names_the_model_and_only_fitting_providers_get_the_request(
    serve, router
):
    router.answers = [Answer([words("При"), words("вет")])]
    events = serve(tools=[FIND_TASKS]).chat().say("Здравствуй")
    assert text_of(events) == "Привет"
    [asked] = router.asked
    assert asked["model"] == "somebody/good-model"
    assert asked["provider"] == {
        "only": ["mistral"],
        "zdr": True,
        "data_collection": "deny",
        "require_parameters": True,
        "max_price": {"prompt": 1, "completion": 5},
    }
    assert [tool["function"]["name"] for tool in asked["tools"]] == [
        *("find_tasks", "search_notes"),
    ]


def test_what_every_request_repeats_comes_from_the_cache(serve, router, monkeypatch):
    monkeypatch.setenv("ASSISTANT_CHAT_MODEL", "anthropic/good-model")
    router.answers = [Answer([words("Привет")])]
    list(read_events(serve().chat().ask(message("Привет", context=CONTEXT))))
    [asked] = router.asked
    assert "cache_control" in asked["tools"][-1]
    rules, day = asked["messages"][:2]
    # The day and the time differ from one message to the next, so they come after what is kept.
    [kept] = rules["content"]
    assert "cache_control" in kept and "Сегодня 2026" not in kept["text"]
    assert "Сегодня 2026" in day["content"]


@pytest.mark.parametrize(
    ("setting", "sent"), [("", "low"), ("none", "none"), ("low", "low")]
)
def test_a_setting_lets_the_model_think_without_showing_it(
    serve, router, monkeypatch, setting, sent
):
    monkeypatch.setenv("ASSISTANT_CHAT_THINKING", setting)
    router.answers = [Answer([words("Привет")])]
    serve().chat().say("Привет")
    reasoning = router.asked[0]["reasoning"]
    assert reasoning["effort"] == sent
    assert reasoning.get("exclude", False) is (sent == "low")


def test_what_the_model_thinks_is_not_for_the_person_but_it_gets_it_back(
    serve, router, monkeypatch
):
    monkeypatch.setenv("ASSISTANT_CHAT_MODEL", "anthropic/good-model")
    monkeypatch.setenv("ASSISTANT_CHAT_THINKING", "low")
    # Claude sends its thinking also when it is asked not to.
    thought = {
        **{"type": "reasoning.text", "text": "Let me think", "signature": "signed"},
        **{"format": "anthropic-claude-v1", "index": 0},
    }
    router.answers = [
        Answer(
            [{"reasoning_details": [thought]}, called("find_tasks", "{}", "call-1")]
        ),
        Answer([words("Нашёл")]),
    ]
    chat = serve(tools=[FIND_TASKS]).chat()
    events = chat.say("Найди")
    assert [kind for kind in types_of(events) if "reasoning" in kind] == []
    assert [number for number, _ in events] == list(range(1, len(events) + 1))
    chat.ask(results(call_1="одна"))
    assert "Let me think" not in str(chat.read())
    assert "reasoning" not in str(chat.read())
    assert "Let me think" in str(router.asked[1]["messages"])


def test_a_reply_stopped_while_the_model_thinks_leaves_nothing(
    serve, router, monkeypatch
):
    monkeypatch.setenv("ASSISTANT_CHAT_MODEL", "anthropic/good-model")
    thought = {"type": "reasoning.text", "text": "Let me think", "index": 0}
    router.answers = [
        Answer([{"reasoning_details": [thought]}, Gate()]),
        Answer([words("Да")]),
    ]
    chat = serve().chat()
    asked = message("Найди")
    with chat.asking(asked) as response:
        assert "start" in types_of([next(read_events(response))])
        until(lambda: bool(router.asked))
        chat.stop(asked["id"])
    assert [said["role"] for said in chat.read()["messages"]] == ["user"]
    chat.say("Ещё")
    assert "Let me think" not in str(router.asked[1]["messages"])


def test_without_a_fitting_provider_the_person_sees_an_error(serve, router, caplog):
    router.answers = [Answer([], refused=(404, "No endpoints found")), Answer([])]
    chat = serve().chat()
    events = chat.say("Привет")
    assert {"type": "error", "errorText": "interrupted"} in [c for _, c in events]
    assert chat.read()["last_reply"]["status"] == "interrupted"
    # One request, and the owner finds the reason.
    assert len(router.asked) == 1
    assert "404" in caplog.text


@pytest.mark.parametrize("status", [400, 401, 500])
def test_the_key_and_the_words_of_the_person_stay_out_of_logs_and_answers(
    serve, router, caplog, status
):
    caplog.set_level(logging.DEBUG)
    router.answers = [Answer([], refused=(status, f"Bad key {KEY} for «Тайна»"))]
    chat = serve().chat()
    response = chat.ask(message("Тайна"))
    assert router.keys == ["Bearer " + KEY]
    for shown in (caplog.text, response.text, str(response.headers)):
        assert KEY not in shown
    assert KEY not in str(chat.read())
    errors = [r.getMessage() for r in caplog.records if r.levelno >= logging.WARNING]
    assert errors and "Тайна" not in str(errors)


def test_the_cost_of_every_request_is_written_down(serve, router, expenses_of):
    router.answers = [
        Answer([called("find_tasks", "{}", "call-1")], cost=0.0125),
        Answer([words("Нашёл")], cost=0.0025),
    ]
    chat = serve(tools=[FIND_TASKS]).chat()
    assert "ещё не было" in expenses_of()
    chat.say("Найди")
    chat.ask(results(call_1="одна"))
    seen = expenses_of()
    assert "somebody/good-model  запросов: 2  $0.0150" in seen
    assert "без цены" not in seen


def test_a_request_that_the_model_has_to_repeat_costs_as_well(
    serve, router, expenses_of
):
    router.answers = [
        Answer([called("no_such_function", "{}", "call-1")], cost=0.01),
        Answer([words("Без функций")], cost=0.02),
    ]
    assert text_of(serve(tools=[FIND_TASKS]).chat().say("Найди")) == "Без функций"
    assert "запросов: 2  $0.0300" in expenses_of()


def test_the_cost_of_a_reply_that_broke_off_is_asked_for_later(
    serve, router, expenses_of
):
    router.answers = [Answer([words("Начало "), Gate()])]
    chat = serve().chat()
    asked = message("Расскажи")
    with chat.asking(asked) as response:
        read_until(read_events(response), "Начало")
        chat.stop(asked["id"])
    assert "без цены от провайдера: 1" in expenses_of()
    router.generations["gen-1"] = 0.0033
    until(lambda: "$0.0033" in expenses_of())
    assert "без цены" not in expenses_of()


@pytest.mark.parametrize("begins", [False, True])
def test_a_silent_model_does_not_hold_the_reply_for_ever(
    serve, router, monkeypatch, expenses_of, begins
):
    monkeypatch.setattr(replies, "FIRST_WORD_TIMEOUT", 0.3)
    monkeypatch.setattr(replies, "ANSWER_TIMEOUT", 0.6)
    router.answers = [Answer([*([words("Начало ")] if begins else []), Gate()])]
    chat = serve().chat()
    chat.say("Расскажи")
    assert chat.read()["last_reply"]["status"] == "interrupted"
    # Also a request without a single word has a number to ask for its cost by.
    router.generations["gen-1"] = 0.0001
    until(lambda: "$0.0001" in expenses_of())


def test_a_request_that_openrouter_never_took_holds_no_money(
    serve, router, monkeypatch, expenses_of
):
    monkeypatch.setattr(replies, "FIRST_WORD_TIMEOUT", 0.2)
    router.answers = [Answer([])]
    router.takes = Gate()
    serve().chat().say("Привет")
    assert "запросов: 1  $0.0000\n" in expenses_of()


def test_a_refused_request_costs_nothing(serve, router, expenses_of):
    router.answers = [Answer([], refused=(429, "Busy"))]
    serve().chat().say("Привет")
    assert "запросов: 1  $0.0000\n" in expenses_of()


@pytest.mark.parametrize(
    ("changed", "named"),
    [
        ({"ASSISTANT_OPENROUTER_API_KEY": ""}, "ASSISTANT_OPENROUTER_API_KEY"),
        ({"ASSISTANT_DAILY_MESSAGES": "many"}, "ASSISTANT_DAILY_MESSAGES"),
        ({"ASSISTANT_DAILY_MESSAGES": "1.5"}, "ASSISTANT_DAILY_MESSAGES"),
        ({"ASSISTANT_MONTHLY_BUDGET_USD": "-1"}, "ASSISTANT_MONTHLY_BUDGET_USD"),
        ({"ASSISTANT_MAX_INPUT_PRICE_USD": "x"}, "ASSISTANT_MAX_INPUT_PRICE_USD"),
        ({"ASSISTANT_TIME_ZONE": "Nowhere"}, "ASSISTANT_TIME_ZONE"),
        ({"ASSISTANT_CHAT_THINKING": "much"}, "ASSISTANT_CHAT_THINKING"),
        ({"ASSISTANT_CHAT_PROVIDERS": "somebody"}, "ASSISTANT_CHAT_PROVIDERS"),
        ({"ASSISTANT_FALLBACK_PROVIDERS": "deepseek"}, "ASSISTANT_FALLBACK_PROVIDERS"),
        ({"ASSISTANT_EMBEDDING_PROVIDERS": "x"}, "ASSISTANT_EMBEDDING_PROVIDERS"),
    ],
    ids=str,
)
def test_the_service_does_not_start_with_a_real_model_and_wrong_settings(
    router, key_endpoint, monkeypatch, changed, named
):
    for name, value in changed.items():
        monkeypatch.setenv(name, value)
    with pytest.raises(ValueError, match=named) as error:
        with TestClient(create_app()):
            pass
    assert KEY not in str(error.value)


def test_a_real_model_starts_with_the_sso_of_production(router, monkeypatch):
    # The consent and the beta decide who reaches it, not the address.
    monkeypatch.setenv("ASSISTANT_ISSUER", "https://sso.up.railway.app")
    with TestClient(create_app()):
        pass


def test_a_key_alone_leaves_the_scripted_model(serve, router, monkeypatch):
    monkeypatch.setenv("ASSISTANT_CHAT_MODEL", "")
    assert "подставная модель" in text_of(serve().chat().say("Привет"))
    assert router.asked == []
