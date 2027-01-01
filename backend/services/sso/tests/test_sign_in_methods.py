"""The ways to sign in of an account: linking Google, unlinking it, and «Войти в существующий»."""

from threading import Event
from uuid import uuid4

import pytest
from conftest import app_with
from fastapi.testclient import TestClient
from provider_app import (
    PASSWORD,
    App,
    account_id,
    account_with_password,
    created,
    gmail,
    in_parallel,
    other_email,
    refresh,
    refused,
    set_password,
    sign_in,
)

# Before the client: sso reads its settings when it starts.
pytestmark = pytest.mark.usefixtures("google")

INVALID = (400, "invalid_sign_in")
SESSION_ENDED = (401, "session_ended")


@pytest.fixture
def account(client, mailbox, email) -> dict:
    """The tokens of an account with a password and `email`."""
    return account_with_password(client, mailbox, email)


def test_enter_the_existing_account_links_google_to_it(client, mailbox, account, email):
    person = gmail()
    app = App(client)
    question = app.sign_in(**person).json()
    assert question["outcome"] == "account_missing"
    tokens = sign_in(client, email).json()
    linked = app.link_pending(question["pending"], tokens["refresh_token"])
    assert (linked.status_code, linked.content) == (204, b"")
    assert app.methods(tokens) == (email, {"password": None, "google": person["email"]})
    [letter] = mailbox.wait_for(email)
    assert letter.subject == "К аккаунту Steady привязан Google"
    again = App(client).sign_in(**person).json()
    assert account_id(again["tokens"]) == account_id(account)
    assert refused(app.link_pending(question["pending"], tokens["refresh_token"])) == (
        INVALID
    )


def test_an_email_without_a_code_does_not_hinder_entering_the_existing_account(
    client, account
):
    person = other_email()
    app = App(client)
    question = app.sign_in(**person).json()
    assert question["outcome"] == "email_code_required"
    linked = app.link_pending(question["pending"], account["refresh_token"])
    assert linked.status_code == 204
    assert App(client).sign_in(**person).json()["outcome"] == "signed_in"


@pytest.mark.parametrize("device", ["mac", "iphone", "android"])
def test_google_is_linked_from_a_session(client, mailbox, account, email, device):
    # No email of Google matters here: the person is in the account already.
    person = other_email()
    linked = App(client, device).link(account["refresh_token"], **person)
    assert linked.json() == {"outcome": "linked"}
    assert App(client).methods(account)[1] == {
        "password": None,
        "google": person["email"],
    }
    mailbox.wait_for(email)
    # The session goes on, its token was not exchanged.
    assert refresh(client, account).status_code == 200
    assert App(client).sign_in(**person).json()["outcome"] == "signed_in"


def test_linking_the_same_google_again_changes_nothing(client, mailbox, account, email):
    person = gmail()
    for _ in range(2):
        linked = App(client).link(account["refresh_token"], **person)
        assert linked.json() == {"outcome": "linked"}
    assert len(mailbox.wait_for(email)) == 1


def test_google_of_another_account_is_not_linked(client, account):
    person = gmail()
    owner = created(client, person)
    refusal = App(client).link(account["refresh_token"], **person)
    assert refused(refusal) == (409, "linked_to_other_account")
    assert App(client).methods(account)[1] == {"password": None}
    again = App(client).sign_in(**person).json()
    assert account_id(again["tokens"]) == account_id(owner)


def test_a_second_google_is_not_linked(client, account):
    first, second = gmail(), gmail()
    App(client).link(account["refresh_token"], **first)
    refusal = App(client).link(account["refresh_token"], **second)
    assert refused(refusal) == (409, "account_has_other_link")
    assert App(client).methods(account)[1]["google"] == first["email"]
    # The same after «Войти в существующий».
    app = App(client)
    pending = app.sign_in(**second).json()["pending"]
    assert refused(app.link_pending(pending, account["refresh_token"])) == (
        409,
        "account_has_other_link",
    )
    # The person stays in the account, and the earlier Google opens it.
    assert refresh(client, account).status_code == 200
    assert App(client).sign_in(**first).json()["outcome"] == "signed_in"


def test_two_accounts_linking_one_google_at_once_leave_it_to_one(
    client, mailbox, account
):
    other = account_with_password(client, mailbox, f"{uuid4()}@example.test")
    person = gmail()
    apps, codes = [], []
    for tokens in (account, other):
        app = App(client)
        address = app.ask_google(app.start_linking(tokens["refresh_token"]), **person)
        apps.append(app)
        codes.append(app.come_back(address))
    answers = in_parallel(
        lambda: apps[0].redeem(codes[0]), lambda: apps[1].redeem(codes[1])
    )
    assert sorted(answer.status_code for answer in answers) == [200, 409]


def test_two_googles_linked_to_one_account_at_once_leave_one(client, account):
    apps = [App(client), App(client)]
    codes = [
        app.come_back(
            app.ask_google(app.start_linking(account["refresh_token"]), **gmail())
        )
        for app in apps
    ]
    answers = in_parallel(
        lambda: apps[0].redeem(codes[0]), lambda: apps[1].redeem(codes[1])
    )
    assert sorted(answer.status_code for answer in answers) == [200, 409]


# Who may change the ways to sign in


def test_changes_need_the_present_token_of_a_live_session(client, mailbox, account):
    app = App(client)
    pending = app.sign_in(**gmail()).json()["pending"]
    spent, present = account, refresh(client, account).json()
    start = {"app": "iphone", "code_challenge": app.challenge}
    for token in (
        spent["refresh_token"],
        present["access_token"],
        "unknown",
        "незнакомый",
    ):
        started = client.post(
            "/account/sign-in-methods/google/start",
            json={**start, "refresh_token": token[:256]},
        )
        assert refused(started) == SESSION_ENDED
        assert refused(app.link_pending(pending, token[:256])) == SESSION_ENDED
        assert refused(app.unlink(token[:256])) == SESSION_ENDED
    # A spent token is refused, but the session stays: nothing was exchanged.
    assert refresh(client, present).status_code == 200


def test_whoever_was_put_out_cannot_finish_a_linking(client, mailbox, account, email):
    app = App(client)
    address = app.ask_google(app.start_linking(account["refresh_token"]), **gmail())
    code = app.come_back(address)
    assert set_password(client, mailbox, email, "another password").status_code == 204
    assert refused(app.redeem(code)) == INVALID
    # Also while the browser is with Google.
    tokens = sign_in(client, email, "another password").json()
    address = app.ask_google(app.start_linking(tokens["refresh_token"]), **gmail())
    client.post("/sessions/logout", json={"refresh_token": tokens["refresh_token"]})
    assert client.get(address).status_code == 400


def test_the_ways_to_sign_in_need_an_access_token(client, account):
    for headers in ({}, {"Authorization": "Bearer " + account["refresh_token"]}):
        answer = client.get("/account/sign-in-methods", headers=headers)
        assert refused(answer) == (401, "Invalid access token")


# Unlinking


def test_unlinking_closes_the_other_sessions_and_keeps_this_one(
    client, mailbox, account, email
):
    person = gmail()
    App(client).link(account["refresh_token"], **person)
    mailbox.wait_for(email)
    others = [
        App(client).sign_in(**person).json()["tokens"],
        sign_in(client, email).json(),
    ]
    assert App(client).unlink(account["refresh_token"]).status_code == 204
    for other in others:
        assert refresh(client, other).status_code == 401
    present = refresh(client, account)
    assert present.status_code == 200
    assert App(client).methods(present.json())[1] == {"password": None}
    letter = mailbox.wait_for(email, count=2)[1]
    assert letter.subject == "Google отвязан от аккаунта Steady"
    # The email of this Google is not the one of the account, so it is a stranger again.
    assert App(client).sign_in(**person).json()["outcome"] == "account_missing"


def test_unlinking_again_does_no_harm(client, mailbox, account, email):
    App(client).link(account["refresh_token"], **gmail())
    App(client).unlink(account["refresh_token"])
    mailbox.wait_for(email, count=2)
    other = sign_in(client, email).json()
    assert App(client).unlink(account["refresh_token"]).status_code == 204
    assert refresh(client, other).status_code == 200
    assert len(mailbox.to(email)) == 2


def test_the_last_way_to_sign_in_stays(client, mailbox):
    person = gmail()
    tokens = created(client, person)
    other = App(client).sign_in(**person).json()["tokens"]
    assert refused(App(client).unlink(tokens["refresh_token"])) == (
        409,
        "last_sign_in_method",
    )
    assert refresh(client, other).status_code == 200
    # With a password it may go.
    set_password(client, mailbox, person["email"], PASSWORD)
    entered = sign_in(client, person["email"]).json()
    assert App(client).unlink(entered["refresh_token"]).status_code == 204


def test_a_sign_in_during_an_unlinking_leaves_no_other_session(client, mailbox, email):
    account = account_with_password(client, mailbox, email)
    person = gmail()
    App(client).link(account["refresh_token"], **person)
    app = App(client)
    code = app.come_back(app.ask_google(app.start(), **person))
    entered, unlinked = in_parallel(
        lambda: app.redeem(code), lambda: App(client).unlink(account["refresh_token"])
    )
    assert unlinked.status_code == 204
    if entered.json()["outcome"] == "signed_in":
        assert refresh(client, entered.json()["tokens"]).status_code == 401
    else:
        assert entered.json()["outcome"] == "account_missing"


# The password, set or changed from the settings


@pytest.mark.parametrize("has_password", [True, False])
def test_a_password_set_in_the_settings_keeps_this_session_only(
    client, mailbox, has_password
):
    person = gmail()
    if has_password:
        account_with_password(client, mailbox, person["email"])
        present = App(client).sign_in(**person).json()["tokens"]
        mailbox.wait_for(person["email"])
    else:
        present = created(client, person)
    other = App(client).sign_in(**person).json()["tokens"]
    changed = set_password(
        client,
        mailbox,
        person["email"],
        "new password",
        refresh_token=present["refresh_token"],
    )
    assert changed.status_code == 204
    assert refresh(client, other).status_code == 401
    assert refresh(client, present).status_code == 200
    assert sign_in(client, person["email"], "new password").status_code == 200


def test_a_password_is_not_set_from_a_session_that_is_over(
    client, mailbox, account, email
):
    stranger = account_with_password(client, mailbox, f"{uuid4()}@example.test")
    assert client.post("/password-resets", json={"email": email}).status_code == 202
    form = {"email": email, "code": mailbox.code(email), "password": "new password"}
    spent, present = account, refresh(client, account).json()
    for token in (spent["refresh_token"], stranger["refresh_token"], "незнакомый"):
        answer = client.post(
            "/password-resets/confirmation", json={**form, "refresh_token": token}
        )
        assert refused(answer) == SESSION_ENDED
    assert refresh(client, present).status_code == 200
    assert refresh(client, stranger).status_code == 200
    # The code is not spent: it still recovers the password without a session.
    recovered = client.post("/password-resets/confirmation", json=form)
    assert recovered.status_code == 204


# Letters


def test_a_failure_of_mail_undoes_nothing(client, mailbox, account, email):
    mailbox.failing = True
    person = gmail()
    assert App(client).link(account["refresh_token"], **person).status_code == 200
    assert App(client).unlink(account["refresh_token"]).status_code == 204
    mailbox.failing = False
    assert App(client).methods(refresh(client, account).json())[1] == {"password": None}


def test_a_letter_is_not_waited_for(client, mailbox, account, email):
    hung: Event = mailbox.open
    hung.clear()
    assert App(client).link(account["refresh_token"], **gmail()).status_code == 200
    assert mailbox.to(email) == []
    hung.set()
    mailbox.wait_for(email)


def test_google_works_without_mail(google, database_url, signing_key, monkeypatch):
    monkeypatch.delenv("SSO_MAIL_TRANSPORT", raising=False)
    with TestClient(app_with(database_url)) as client:
        person = gmail()
        tokens = created(client, person)
        assert App(client).sign_in(**person).json()["outcome"] == "signed_in"
        assert refresh(client, tokens).status_code == 200
        app = App(client)
        pending = app.sign_in(**other_email()).json()["pending"]
        assert refused(app.request_email_code(pending)) == (503, "mail_unavailable")
