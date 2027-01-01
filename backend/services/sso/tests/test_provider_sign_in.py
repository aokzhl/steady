"""Sign-in through Google, from the app to the tokens, with a stand-in for Google."""

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from unittest.mock import patch

import pytest
from conftest import app_with
from fastapi.testclient import TestClient
from provider_app import (
    App,
    account_id,
    gmail,
    other_email,
    refused,
    subject,
    workspace,
)
from sqlalchemy import Engine, create_engine, event, text

from sso.accounts import service as accounts

PASSWORD = "first password"
OTHER = "another password"
INVALID = (400, "invalid_sign_in")


@pytest.fixture
def client(google, database_url, mailbox, signing_key) -> Iterator[TestClient]:
    with TestClient(app_with(database_url, mail=mailbox)) as client:
        yield client


@pytest.fixture
def database(database_url) -> Iterator[Engine]:
    engine = create_engine(database_url)
    yield engine
    engine.dispose()


@pytest.fixture
def clock():
    with (
        patch("sso.providers.service.datetime", wraps=datetime) as clock,
        patch("sso.registration.service.datetime", clock),
    ):
        clock.now.return_value = datetime.now(UTC)

        def advance(**delta):
            clock.now.return_value += timedelta(**delta)

        clock.advance = advance
        yield clock


def register(client, email, password=PASSWORD):
    return client.post("/accounts", json={"email": email, "password": password})


def sign_in(client, email, password=PASSWORD):
    return client.post("/sessions", json={"email": email, "password": password})


def refresh(client, tokens):
    return client.post(
        "/sessions/refresh", json={"refresh_token": tokens["refresh_token"]}
    )


def set_password(client, mailbox, email, password, **form):
    sent = len(mailbox.to(email))
    assert client.post("/password-resets", json={"email": email}).status_code == 202
    return client.post(
        "/password-resets/confirmation",
        json={
            "email": email,
            "code": mailbox.code(email, sent + 1),
            "password": password,
            **form,
        },
    )


def account_with_password(client, mailbox, email) -> dict:
    """The tokens of a confirmed account with PASSWORD."""
    assert register(client, email).status_code == 202
    confirmed = client.post(
        "/accounts/confirmation",
        json={"email": email, "code": mailbox.code(email), "password": PASSWORD},
    )
    assert confirmed.status_code == 204
    mailbox.letters.clear()
    return sign_in(client, email).json()


def accounts_of(database, email) -> int:
    with database.connect() as connection:
        found = connection.execute(
            text("SELECT count(*) FROM accounts WHERE email = :email"), {"email": email}
        )
        return found.scalar_one()


def in_parallel(*actions):
    barrier = Barrier(len(actions))

    def run(action):
        barrier.wait(timeout=5)
        return action()

    with ThreadPoolExecutor(len(actions)) as pool:
        return list(pool.map(run, actions))


def created(client, person) -> dict:
    """The tokens of an account just created through Google."""
    app = App(client)
    pending = app.sign_in(**person).json()["pending"]
    return app.create(pending).json()["tokens"]


# The table of the specification


@pytest.mark.parametrize("person", [gmail, workspace])
def test_google_vouches_and_the_email_has_an_account(client, mailbox, person):
    person = person()
    existing = account_with_password(client, mailbox, person["email"])
    outcome = App(client).sign_in(**person).json()
    assert outcome["outcome"] == "signed_in"
    assert account_id(outcome["tokens"]) == account_id(existing)
    [letter] = mailbox.wait_for(person["email"])
    assert letter.subject == "К аккаунту Steady привязан Google"
    assert person["email"] in letter.text
    # The password and the other devices stay.
    assert refresh(client, existing).status_code == 200
    assert sign_in(client, person["email"]).status_code == 200
    # The second sign-in finds the link and writes nobody.
    assert App(client).sign_in(**person).json()["outcome"] == "signed_in"
    assert len(mailbox.to(person["email"])) == 1


@pytest.mark.parametrize("person", [gmail, workspace])
def test_google_vouches_and_there_is_no_account(client, mailbox, database, person):
    person = person()
    app = App(client)
    asked = app.sign_in(**person)
    assert asked.headers["cache-control"] == "no-store"
    question = asked.json()
    assert (question["outcome"], question["email"], question["expires_in"]) == (
        "account_missing",
        person["email"],
        1800,
    )
    assert accounts_of(database, person["email"]) == 0
    tokens = app.create(question["pending"]).json()["tokens"]
    assert refresh(client, tokens).status_code == 200
    assert app.methods(tokens) == (person["email"], {"google": person["email"]})
    # The choice is made once.
    assert refused(app.create(question["pending"])) == INVALID
    again = App(client, "android").sign_in(**person).json()
    assert account_id(again["tokens"]) == account_id(tokens)
    assert mailbox.to(person["email"]) == []


NOT_VOUCHED = [
    lambda: other_email(),
    lambda: other_email(verified=False),
    lambda: workspace(verified=False),
]


@pytest.mark.parametrize("person", NOT_VOUCHED)
def test_google_does_not_vouch_and_the_email_has_an_account(client, mailbox, person):
    person = person()
    existing = account_with_password(client, mailbox, person["email"])
    app = App(client)
    question = app.sign_in(**person).json()
    assert question["outcome"] == "email_code_required"
    assert app.request_email_code(question["pending"]).status_code == 202
    code = mailbox.code(person["email"])
    outcome = app.confirm_email(question["pending"], code).json()
    assert outcome["outcome"] == "signed_in"
    assert account_id(outcome["tokens"]) == account_id(existing)
    letters = mailbox.wait_for(person["email"], count=2)
    assert letters[1].subject == "К аккаунту Steady привязан Google"
    # The next time Google is enough.
    assert App(client).sign_in(**person).json()["outcome"] == "signed_in"


@pytest.mark.parametrize("person", NOT_VOUCHED)
def test_google_does_not_vouch_and_there_is_no_account(
    client, mailbox, database, person
):
    person = person()
    app = App(client)
    question = app.sign_in(**person).json()
    assert question["outcome"] == "email_code_required"
    # Without the code the account cannot be created either.
    early = app.create(question["pending"]).json()
    assert early["outcome"] == "email_code_required"
    app.request_email_code(question["pending"])
    code = mailbox.code(person["email"])
    missing = app.confirm_email(question["pending"], code).json()
    assert (missing["outcome"], missing["email"]) == (
        "account_missing",
        person["email"],
    )
    assert accounts_of(database, person["email"]) == 0
    assert app.create(missing["pending"]).json()["outcome"] == "signed_in"
    assert accounts_of(database, person["email"]) == 1
    assert App(client).sign_in(**person).json()["outcome"] == "signed_in"


def test_before_the_code_nothing_tells_whether_the_email_has_an_account(
    client, mailbox
):
    known, unknown = other_email(), other_email()
    account_with_password(client, mailbox, known["email"])
    answers = []
    for person in (known, unknown):
        app = App(client)
        code = app.come_back(app.ask_google(app.start(), **person))
        statements = []

        def note(_connection, _cursor, statement, *_, seen=statements):
            seen.append(statement)

        event.listen(Engine, "before_cursor_execute", note)
        try:
            question = app.redeem(code)
            sent = app.request_email_code(question.json()["pending"])
            wrong = app.confirm_email(question.json()["pending"], "00000x")
        finally:
            event.remove(Engine, "before_cursor_execute", note)
        body = question.json() | {"pending": "", "email": ""}
        answers.append((body, sent.status_code, refused(wrong), statements))
    assert answers[0] == answers[1]


# Who the person is


def test_a_changed_email_at_google_opens_the_same_account(client, mailbox, database):
    person = gmail()
    tokens = created(client, person)
    somebody = gmail()
    account_with_password(client, mailbox, somebody["email"])
    moved = person | {"email": somebody["email"]}
    again = App(client).sign_in(**moved).json()
    assert account_id(again["tokens"]) == account_id(tokens)
    # The email of the account stays, the one of Google is shown as it is now.
    assert App(client).methods(again["tokens"]) == (
        person["email"],
        {"google": somebody["email"]},
    )


def test_the_case_of_an_email_does_not_matter(client, mailbox):
    person = gmail()
    existing = account_with_password(client, mailbox, person["email"])
    outcome = App(client).sign_in(**person | {"email": person["email"].upper()}).json()
    assert account_id(outcome["tokens"]) == account_id(existing)


@pytest.mark.parametrize("email", ["none", "nobody", "\u212aim@gmail.com"])
def test_a_new_person_needs_an_email_a_letter_can_reach(client, email):
    person = gmail() | {"email": email}
    assert refused(App(client).sign_in(**person)) == (409, "email_unusable")


def test_a_known_person_signs_in_without_an_email(client):
    person = gmail()
    tokens = created(client, person)
    again = App(client).sign_in(**person | {"email": "none"}).json()
    assert account_id(again["tokens"]) == account_id(tokens)
    assert App(client).methods(tokens)[1] == {"google": person["email"]}


def test_another_google_with_the_email_of_an_account_is_refused(client):
    person = workspace()
    tokens = created(client, person)
    # The address went to a new employee.
    successor = person | {"sub": subject()}
    assert refused(App(client).sign_in(**successor)) == (409, "account_has_other_link")
    assert App(client).sign_in(**person).json()["outcome"] == "signed_in"
    assert refresh(client, tokens).status_code == 200


# An account somebody else may have begun


def test_an_unfinished_registration_leaves_a_stranger_no_password(
    client, mailbox, clock
):
    person = gmail()
    register(client, person["email"], "password of a stranger")
    code = mailbox.code(person["email"])
    created(client, person)
    early = sign_in(client, person["email"], "password of a stranger")
    assert refused(early) == (401, "Invalid email or password")
    confirmed = client.post(
        "/accounts/confirmation",
        json={"email": person["email"], "code": code, "password": OTHER},
    )
    assert confirmed.status_code == 400


def test_an_old_account_with_an_unconfirmed_email_loses_its_password(client, database):
    person = gmail()
    with database.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO accounts (id, email, password_hash, confirmed) "
                "VALUES (gen_random_uuid(), :email, :hash, false)"
            ),
            {"email": person["email"], "hash": accounts.hash_password(PASSWORD)},
        )
    assert sign_in(client, person["email"]).status_code == 403
    outcome = App(client).sign_in(**person).json()
    assert outcome["outcome"] == "signed_in"
    assert sign_in(client, person["email"]).status_code == 401
    assert "password" not in App(client).methods(outcome["tokens"])[1]


# An account without a password


def test_an_account_without_a_password_refuses_as_if_it_were_wrong(client, mailbox):
    person, other = gmail(), gmail()
    created(client, person)
    account_with_password(client, mailbox, other["email"])
    answers = []
    for email in (person["email"], other["email"], "nobody@gmail.com"):
        with patch(
            "sso.accounts.service.verify_password", side_effect=accounts.verify_password
        ) as verified:
            answer = sign_in(client, email, "wrong password")
        answers.append((refused(answer), verified.call_count))
    assert answers == [((401, "Invalid email or password"), 2)] * 3


def test_the_stand_in_for_a_password_costs_what_a_password_does():
    def parameters(password_hash):
        return password_hash.split("$")[1:4]

    assert parameters(accounts.NO_PASSWORD) == parameters(accounts.hash_password("x"))
    assert not accounts.verify_password("", accounts.NO_PASSWORD)


def test_a_password_is_added_by_a_code_and_google_stays(client, mailbox):
    person = gmail()
    tokens = created(client, person)
    assert set_password(client, mailbox, person["email"], OTHER).status_code == 204
    # As any change of the password, it closes the sessions.
    assert refresh(client, tokens).status_code == 401
    entered = sign_in(client, person["email"], OTHER)
    assert entered.status_code == 200
    assert account_id(entered.json()) == account_id(tokens)
    assert set(App(client).methods(entered.json())[1]) == {"password", "google"}
    assert App(client).sign_in(**person).json()["outcome"] == "signed_in"


# Each secret works once, in time and for its own app


def test_the_code_works_once_and_only_with_the_secret_of_its_app(client):
    app, thief = App(client), App(client)
    code = app.come_back(app.ask_google(app.start(), **gmail()))
    assert refused(app.redeem(code, thief.verifier)) == INVALID
    # The thief has not spent it.
    assert app.redeem(code).status_code == 200
    assert refused(app.redeem(code)) == INVALID
    assert refused(app.redeem("unknown")) == INVALID


def test_every_secret_has_its_time(client, mailbox, clock):
    app = App(client)
    late = app.ask_google(app.start(), **gmail())
    clock.advance(minutes=15)
    assert client.get(late).status_code == 400

    person = other_email()
    code = app.come_back(app.ask_google(app.start(), **person))
    clock.advance(minutes=5)
    assert refused(app.redeem(code)) == INVALID

    pending = app.sign_in(**person).json()["pending"]
    clock.advance(minutes=29, seconds=59)
    assert app.request_email_code(pending).status_code == 202
    digits = mailbox.code(person["email"])
    clock.advance(seconds=1)
    for late in (
        app.request_email_code(pending),
        app.confirm_email(pending, digits),
        app.create(pending),
    ):
        assert refused(late) == INVALID


def test_sign_ins_nobody_finished_are_deleted(client, database, clock):
    for _ in range(3):
        App(client).start()
    clock.advance(minutes=15)
    App(client).start()
    with database.connect() as connection:
        outdated = connection.execute(
            text("SELECT count(*) FROM provider_sign_ins WHERE expires_at <= :now"),
            {"now": clock.now()},
        )
        assert outdated.scalar_one() == 0


def test_a_code_of_one_step_does_not_open_another(client):
    app = App(client)
    code = app.come_back(app.ask_google(app.start(), **gmail()))
    assert refused(app.create(code)) == INVALID
    pending = app.redeem(code).json()["pending"]
    assert refused(app.redeem(pending)) == INVALID


# The code from a letter


def test_the_code_from_a_letter_is_guessed_five_times(client, mailbox, clock):
    person = other_email()
    app = App(client)
    pending = app.sign_in(**person).json()["pending"]
    assert app.request_email_code(pending).status_code == 202
    early = app.request_email_code(pending)
    assert (early.status_code, early.headers["retry-after"]) == (429, "60")
    code = mailbox.code(person["email"])
    wrong = f"{(int(code) + 1) % 1_000_000:06}"
    for _ in range(5):
        assert refused(app.confirm_email(pending, wrong)) == (400, "wrong_code")
    assert refused(app.confirm_email(pending, code)) == (429, "Too many attempts")
    clock.advance(seconds=61)
    app.request_email_code(pending)
    second = mailbox.code(person["email"], count=2)
    assert app.confirm_email(pending, second).status_code == 200


def test_a_code_for_google_does_not_reset_the_password(client, mailbox):
    person = other_email()
    account_with_password(client, mailbox, person["email"])
    app = App(client)
    app.request_email_code(app.sign_in(**person).json()["pending"])
    reset = client.post(
        "/password-resets/confirmation",
        json={
            "email": person["email"],
            "code": mailbox.code(person["email"]),
            "password": OTHER,
        },
    )
    assert reset.status_code == 400


def test_a_letter_that_was_not_sent_can_be_asked_for_at_once(client, mailbox):
    person = other_email()
    app = App(client)
    pending = app.sign_in(**person).json()["pending"]
    mailbox.failing = True
    assert refused(app.request_email_code(pending)) == (503, "Mail unavailable")
    mailbox.failing = False
    assert app.request_email_code(pending).status_code == 202
    code = mailbox.code(person["email"])
    assert app.confirm_email(pending, code).json()["outcome"] == "account_missing"


# At the same moment


def test_two_sign_ins_at_once_create_one_account(client, database):
    person = gmail()
    apps = [App(client), App(client)]
    pending = [app.sign_in(**person).json()["pending"] for app in apps]
    first, second = in_parallel(
        lambda: apps[0].create(pending[0]), lambda: apps[1].create(pending[1])
    )
    assert first.json()["outcome"] == second.json()["outcome"] == "signed_in"
    assert account_id(first.json()["tokens"]) == account_id(second.json()["tokens"])
    assert accounts_of(database, person["email"]) == 1


def test_two_sign_ins_at_once_make_one_link(client, mailbox):
    person = gmail()
    existing = account_with_password(client, mailbox, person["email"])
    apps = [App(client), App(client)]
    codes = [app.come_back(app.ask_google(app.start(), **person)) for app in apps]
    both = in_parallel(
        lambda: apps[0].redeem(codes[0]), lambda: apps[1].redeem(codes[1])
    )
    for outcome in both:
        assert account_id(outcome.json()["tokens"]) == account_id(existing)
    assert len(mailbox.wait_for(person["email"])) == 1


def test_one_code_redeemed_twice_at_once_works_once(client):
    person = gmail()
    created(client, person)
    app = App(client)
    code = app.come_back(app.ask_google(app.start(), **person))
    statuses = in_parallel(*[lambda: app.redeem(code).status_code] * 3)
    assert sorted(statuses) == [200, 400, 400]


def test_a_registration_confirmed_meanwhile_is_entered_and_not_doubled(
    client, mailbox, database
):
    person = gmail()
    app = App(client)
    pending = app.sign_in(**person).json()["pending"]
    existing = account_with_password(client, mailbox, person["email"])
    outcome = app.create(pending).json()
    assert account_id(outcome["tokens"]) == account_id(existing)
    assert sign_in(client, person["email"]).status_code == 200
