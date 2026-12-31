"""Nothing reaches the model without a consent that is current and a place on the list of the beta."""

import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from uuid import uuid4

import pytest
from openrouter_stub import Answer, words
from script import Gate, Script, call
from service import message, read_events, read_until, results, text_of, types_of
from test_openrouter import FIND_TASKS

from assistant.consent.providers import providers_from


def refusal(response):
    return response.status_code, response.json()["detail"]


def test_the_consent_names_what_is_sent_to_whom_and_that_nothing_changes_by_itself(
    serve,
):
    account = serve().account(consents=False)
    access = account.access()
    assert (access["in_beta"], access["consent_given"]) == (True, False)
    text = access["consent"]
    assert text["recipients"] == ["OpenRouter", "Cohere", "Mistral"]
    assert text["sent"] == (
        "Ваши сообщения, задачи, заметки, проекты, метки и результаты фокуса, а также дата, время и часовой пояс"
    )
    assert text["recipients_note"] == (
        "OpenRouter, а через него – Cohere или Mistral для ответов и Cohere для поиска по заметкам. "
        "Используем только тех, кто не хранит данные. "
        "Чтобы искать по смыслу, названия и заметки всех задач отправляются сразу после разрешения и при каждой правке. "
        "Чаты хранятся на сервере Steady, пока вы их не удалите"
    )
    assert text["summary"] == (
        "Сообщения, задачи, заметки, проекты, метки, результаты фокуса, дата, время и часовой пояс "
        "отправляются OpenRouter, Cohere и Mistral"
    )
    assert text["changes"] == "Ничего без вашего нажатия"


def test_without_consent_nothing_is_answered_and_the_past_can_be_read_and_deleted(
    serve,
):
    script = Script([call("find_tasks", "{}", "call-1")], ["Готово"], ["Снова"])
    account = serve(model=script.model, tools=[FIND_TASKS]).account(consents=False)
    chat = account.chat()
    assert refusal(chat.ask(message("Привет"))) == (403, "consent_required")
    assert chat.request("GET").status_code == 404

    assert account.agree().status_code == 200
    asked = message("Найди")
    assert chat.ask(asked).status_code == 200
    assert account.withdraw().status_code == 204
    assert account.access()["consent_given"] is False
    for refused in (message("Ещё"), results(call_1="одна"), asked):
        assert refusal(chat.ask(refused)) == (403, "consent_required")
    assert len(script.requests) == 1
    # What was said can still be read, event by event as well, and deleted.
    assert chat.texts()[0] == ("user", "Найди")
    assert types_of(chat.events(asked["id"]))[-1] == "[DONE]"
    assert [each["title"] for each in account.chats()] == ["Найди"]
    assert chat.request("DELETE").status_code == 204
    assert account.chats() == []

    # Given again, it works again.
    account.agree()
    assert text_of(account.chat().say("Привет")) == "Готово"


@pytest.mark.parametrize(
    "change",
    [
        {"recipients": ("OpenRouter", "Anthropic")},
        {"sent": "Ваши сообщения, задачи и файлы"},
    ],
)
def test_a_change_of_the_recipients_or_of_the_text_asks_again(serve, change):
    account = serve(model=Script(["Раз"]).model).account()
    account.chat().say("Привет")
    changed = replace(providers_from({}).consent, **change)
    script = Script(["Два"])
    later = serve(model=script.model, consent=changed).account(
        account.id, consents=False
    )
    access = later.access()
    assert access["consent_given"] is False
    assert refusal(later.chat().ask(message("Ещё"))) == (403, "consent_required")
    # An open window still shows the old text: agreeing to it is no consent to the new one.
    old = account.access()["consent"]["version"]
    assert refusal(later.agree(old)) == (409, "consent_changed")
    assert refusal(later.chat().ask(message("Ещё"))) == (403, "consent_required")
    assert not script.requests
    assert later.agree().json()["consent_given"] is True
    assert text_of(later.chat().say("Ещё")) == "Два"


def test_another_provider_in_the_settings_asks_everybody_again(
    serve, router, monkeypatch
):
    account = serve().account()
    assert account.access()["consent_given"] is True
    monkeypatch.setenv("ASSISTANT_CHAT_PROVIDERS", "openai, azure")
    monkeypatch.setenv("ASSISTANT_EMBEDDING_PROVIDERS", "google-vertex")
    later = serve().account(account.id, consents=False)
    access = later.access()
    assert access["consent_given"] is False
    assert access["consent"]["recipients"] == [
        *("OpenRouter", "Cohere", "Microsoft", "OpenAI", "Google"),
    ]
    assert refusal(later.chat().ask(message("Ещё"))) == (403, "consent_required")
    # The text and the requests come from one list.
    later.agree()
    router.answers = [Answer([words("Да")])]
    later.chat().say("Ещё")
    assert router.asked[-1]["provider"]["only"] == ["openai", "azure"]


def test_the_second_model_is_in_the_consent_from_the_start(serve, router, monkeypatch):
    account = serve().account()
    monkeypatch.setenv("ASSISTANT_FALLBACK_MODEL", "another/spare-model")
    later = serve().account(account.id, consents=False)
    assert later.access()["consent_given"] is True
    # Nor does it ask again when the two change places.
    monkeypatch.setenv("ASSISTANT_CHAT_PROVIDERS", "cohere")
    monkeypatch.setenv("ASSISTANT_FALLBACK_PROVIDERS", "mistral")
    swapped = serve().account(account.id, consents=False)
    assert swapped.access()["consent_given"] is True


def test_a_provider_of_both_models_is_named_once(serve, router, monkeypatch):
    monkeypatch.setenv("ASSISTANT_CHAT_PROVIDERS", "google-vertex")
    monkeypatch.setenv("ASSISTANT_FALLBACK_PROVIDERS", "amazon-bedrock")
    monkeypatch.setenv("ASSISTANT_EMBEDDING_PROVIDERS", "google-vertex")
    text = serve().account(consents=False).access()["consent"]
    assert text["recipients"] == ["OpenRouter", "Amazon", "Google"]
    assert "отправляются OpenRouter, Amazon и Google" in text["summary"]


def test_withdrawing_ends_the_replies_at_once_and_keeps_the_chats(serve):
    script = Script(["Начало ", Gate()])
    account = serve(model=script.model).account()
    chat = account.chat()
    with chat.asking(message("Расскажи")) as response:
        events = read_events(response)
        read_until(events, "Начало")
        assert account.withdraw().status_code == 204
        assert "abort" in types_of(list(events))
    assert chat.read()["last_reply"]["status"] == "stopped"
    assert chat.texts() == [("user", "Расскажи"), ("assistant", "Начало ")]
    # Nothing is left to withdraw.
    assert account.withdraw().status_code == 204


def test_withdrawing_can_delete_all_chats_of_the_account_alone(serve):
    service = serve(model=Script(["Чужое"], ["Раз"], ["Начало ", Gate()]).model)
    other = service.account()
    other.chat().say("Личное")
    account = service.account()
    finished, running = account.chat(), account.chat()
    asked = finished.say("Привет") and message("Расскажи")
    with running.asking(asked) as response:
        read_until(read_events(response), "Начало")
        assert account.withdraw(delete_chats=True).status_code == 204
    assert account.chats() == []
    for chat in (finished, running):
        assert chat.request("GET").status_code == 404
    assert running.request("GET", f"/replies/{asked['id']}/events").status_code == 404
    assert [each["title"] for each in other.chats()] == ["Личное"]
    assert other.access()["consent_given"] is True


def test_a_message_sent_together_with_the_withdrawal_is_refused_or_stopped(serve):
    """Whichever comes first, no reply is left running after the withdrawal."""
    service = serve(model=Script(*[["Слово ", Gate()] for _ in range(20)]).model)
    for _ in range(10):
        account = service.account()
        chat = account.chat()
        with ThreadPoolExecutor(2) as pool:
            sent = pool.submit(chat.ask, message("Привет"))
            assert account.withdraw().status_code == 204
            if sent.result().status_code == 200:
                assert chat.read()["last_reply"]["status"] == "stopped"
            else:
                assert refusal(sent.result()) == (403, "consent_required")


def beta(database_url, *arguments):
    """The command of the team, as it runs on the server."""
    return subprocess.run(
        [sys.executable, "-m", "assistant.beta", *arguments],
        env={**os.environ, "PYTHONPATH": "src", "ASSISTANT_DATABASE_URL": database_url},
        capture_output=True,
        text=True,
    )


def test_a_command_lets_an_account_into_the_beta_and_out_of_it_under_one_token(
    serve, database_url
):
    script = Script(["Раз"], ["Два"])
    account = serve(model=script.model).account(in_beta=False, consents=False)
    chat = account.chat()
    assert account.access()["in_beta"] is False
    assert refusal(account.agree()) == (403, "not_in_beta")
    assert refusal(chat.ask(message("Привет"))) == (403, "not_in_beta")

    for _ in range(2):
        added = beta(database_url, "add", account.id)
        assert added.returncode == 0, added.stderr
    assert account.id in beta(database_url, "list").stdout
    assert account.access()["in_beta"] is True
    assert refusal(chat.ask(message("Привет"))) == (403, "consent_required")
    account.agree()
    assert text_of(chat.say("Привет")) == "Раз"

    assert beta(database_url, "remove", account.id).returncode == 0
    assert account.id not in beta(database_url, "list").stdout
    assert account.access()["in_beta"] is False
    assert refusal(chat.ask(message("Ещё"))) == (403, "not_in_beta")
    assert len(script.requests) == 1


def test_the_command_refuses_what_is_not_the_id_of_an_account(database_url):
    for wrong in (["add", "somebody@steady.test"], ["add"], ["remove", "1"]):
        refused = beta(database_url, *wrong)
        assert refused.returncode == 2
        assert "Traceback" not in refused.stderr
    assert beta(database_url, "remove", str(uuid4())).returncode == 1
