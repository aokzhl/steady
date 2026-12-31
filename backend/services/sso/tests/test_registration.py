import logging
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import UTC, datetime, timedelta
from io import StringIO
from threading import Barrier, Event, Lock, Timer
from unittest.mock import patch
from uuid import uuid4

import jwt
import pytest
from conftest import app_with
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, event, text

from sso.accounts import __main__ as accounts_command
from sso.accounts import service as accounts

PASSWORD = "first password"
OTHER = "another password"


def register(client, email, password=PASSWORD):
    return client.post("/accounts", json={"email": email, "password": password})


def confirm(client, email, code, password=PASSWORD):
    return client.post(
        "/accounts/confirmation",
        json={"email": email, "code": code, "password": password},
    )


def resend(client, email):
    return client.post("/accounts/confirmation/code", json={"email": email})


def request_reset(client, email):
    return client.post("/password-resets", json={"email": email})


def reset(client, email, code, password=OTHER):
    return client.post(
        "/password-resets/confirmation",
        json={"email": email, "code": code, "password": password},
    )


def sign_in(client, email, password=PASSWORD):
    return client.post("/sessions", json={"email": email, "password": password})


def refresh(client, tokens):
    return client.post(
        "/sessions/refresh", json={"refresh_token": tokens["refresh_token"]}
    )


def account_id(tokens):
    return jwt.decode(tokens["access_token"], options={"verify_signature": False})[
        "sub"
    ]


def wrong(code):
    return f"{(int(code) + 1) % 1_000_000:06}"


@pytest.fixture
def clock():
    with patch("sso.registration.service.datetime", wraps=datetime) as clock:
        clock.now.return_value = datetime.now(UTC)

        def advance(**delta):
            clock.now.return_value += timedelta(**delta)

        clock.advance = advance
        yield clock


@pytest.fixture
def account(client, mailbox):
    """The email of a confirmed account with PASSWORD."""
    email = f"{uuid4()}@example.test"
    assert register(client, email).status_code == 202
    assert confirm(client, email, mailbox.code(email)).status_code == 204
    mailbox.letters.clear()
    return email


def answer(response):
    ignored = {"date", "server"}
    headers = {k: v for k, v in response.headers.items() if k not in ignored}
    return response.status_code, response.content, headers


def test_a_registration_signs_in_only_after_its_code(client, mailbox, email):
    registered = register(client, f" {email.upper()} ")
    assert answer(registered)[:2] == (202, b"")
    assert registered.headers["cache-control"] == "no-store"
    early = sign_in(client, email)
    assert (early.status_code, early.json()) == (
        403,
        {"detail": "email_not_confirmed"},
    )
    assert sign_in(client, email, OTHER).status_code == 401

    code = mailbox.code(email)
    assert confirm(client, email, wrong(code)).status_code == 400
    assert confirm(client, email, code).status_code == 204
    tokens = sign_in(client, email)
    assert tokens.status_code == 200
    assert refresh(client, tokens.json()).status_code == 200
    # The code worked once.
    assert confirm(client, email, code, OTHER).status_code == 400
    assert sign_in(client, email, OTHER).status_code == 401


def test_a_repeated_registration_replaces_the_password_and_the_code(
    client, mailbox, email, clock
):
    register(client, email)
    first = mailbox.code(email)
    clock.advance(seconds=61)
    assert register(client, email, OTHER).status_code == 202
    second = mailbox.code(email, count=2)
    assert sign_in(client, email).status_code == 401
    assert sign_in(client, email, OTHER).status_code == 403
    if first != second:
        assert confirm(client, email, first).status_code == 400
    assert confirm(client, email, second, OTHER).status_code == 204
    assert sign_in(client, email).status_code == 401
    assert sign_in(client, email, OTHER).status_code == 200


def test_a_stranger_registering_the_same_email_gets_no_way_in(
    client, mailbox, email, clock
):
    register(client, email)
    clock.advance(seconds=61)
    # The stranger comes last, and the owner enters the code of that letter.
    register(client, email, "password of a stranger")
    assert confirm(client, email, mailbox.code(email, count=2)).status_code == 204
    assert sign_in(client, email, "password of a stranger").status_code == 401
    assert sign_in(client, email).status_code == 200


def test_registering_an_existing_account_only_writes_to_its_owner(
    client, mailbox, account
):
    free = f"{uuid4()}@example.test"
    taken = register(client, account, OTHER)
    assert answer(taken) == answer(register(client, free, OTHER))
    [letter] = mailbox.to(account)
    assert "уже есть" in letter.text
    assert not any(character.isdigit() for character in letter.text)
    # Signing in with the password just registered tells nothing either.
    assert answer(sign_in(client, account, OTHER)) == answer(
        sign_in(client, free, OTHER)
    )
    assert confirm(client, account, "000000", OTHER).status_code == 400
    assert sign_in(client, account).status_code == 200


@pytest.mark.parametrize(
    "path", ["/accounts", "/accounts/confirmation/code", "/password-resets"]
)
def test_a_code_is_sent_at_most_once_a_minute_and_five_times_an_hour(
    client, mailbox, email, clock, path
):
    def request(address):
        body = {"email": address}
        if path == "/accounts":
            body["password"] = PASSWORD
        return client.post(path, json=body)

    unknown = f"{uuid4()}@example.test"
    assert register(client, email).status_code == 202
    if path == "/password-resets":
        assert request(email).status_code == 202
        mailbox.wait_for(email, count=2)
        mailbox.letters.pop(0)
    # An unknown email runs into the same limits.
    request(unknown)
    clock.advance(seconds=59)
    for address in (email, unknown):
        early = request(address)
        assert (early.status_code, early.headers["retry-after"]) == (429, "1")
    clock.advance(seconds=1)
    for _ in range(4):
        assert answer(request(email)) == answer(request(unknown))
        clock.advance(seconds=60)
    for address in (email, unknown):
        sixth = request(address)
        assert sixth.status_code == 429
        assert sixth.headers["retry-after"] == str(3600 - 5 * 60)
    mailbox.wait_for(email, count=5)
    clock.advance(minutes=55)
    assert request(email).status_code == 202


def test_parallel_requests_send_one_code(client, mailbox, email):
    register(client, email)
    statuses = in_parallel(4, lambda: request_reset(client, email).status_code)
    assert sorted(statuses) == [202, 429, 429, 429]
    # One letter of the registration, one of the reset.
    mailbox.wait_for(email, count=2)
    fresh = f"{uuid4()}@example.test"
    statuses = in_parallel(4, lambda: register(client, fresh).status_code)
    assert sorted(statuses) == [202, 429, 429, 429]


def in_parallel(count, action):
    barrier = Barrier(count)

    def run(_):
        barrier.wait(timeout=5)
        return action()

    with ThreadPoolExecutor(count) as pool:
        return list(pool.map(run, range(count)))


def test_only_one_of_two_simultaneous_confirmations_succeeds(client, mailbox, email):
    register(client, email)
    code = mailbox.code(email)
    statuses = in_parallel(2, lambda: confirm(client, email, code).status_code)
    assert sorted(statuses) == [204, 400]


def test_parallel_guesses_cannot_exceed_the_attempts(client, mailbox, email):
    register(client, email)
    code = mailbox.code(email)
    statuses = in_parallel(8, lambda: confirm(client, email, wrong(code)).status_code)
    assert sorted(statuses) == [400] * 5 + [429] * 3
    assert confirm(client, email, code).status_code == 429


@pytest.mark.parametrize("known", [True, False])
def test_five_wrong_attempts_end_a_reset_code_of_any_email(
    client, mailbox, email, clock, known
):
    if known:
        register(client, email)
    request_reset(client, email)
    code = mailbox.code(email, count=2) if known else "000000"
    answers = [reset(client, email, wrong(code)).status_code for _ in range(6)]
    assert answers == [400] * 5 + [429]
    assert reset(client, email, code).status_code == 429
    clock.advance(seconds=61)
    assert request_reset(client, email).status_code == 202
    if known:
        code = mailbox.code(email, count=3)
        assert reset(client, email, code).status_code == 204


def test_a_code_expires_in_fifteen_minutes(client, mailbox, email, clock):
    register(client, email)
    code = mailbox.code(email)
    clock.advance(minutes=15)
    assert confirm(client, email, code).status_code == 400
    assert resend(client, email).status_code == 202
    clock.advance(minutes=14, seconds=59)
    assert confirm(client, email, mailbox.code(email, count=2)).status_code == 204


def test_a_reset_code_expires_in_fifteen_minutes(client, mailbox, account, clock):
    request_reset(client, account)
    code = mailbox.code(account)
    clock.advance(minutes=15)
    assert reset(client, account, code).status_code == 400
    request_reset(client, account)
    clock.advance(minutes=14, seconds=59)
    assert reset(client, account, mailbox.code(account, count=2)).status_code == 204


def test_a_code_serves_only_its_purpose_and_its_email(client, mailbox, account):
    other = f"{uuid4()}@example.test"
    register(client, other)
    request_reset(client, account)
    code = mailbox.code(account)
    assert confirm(client, account, code).status_code == 400
    if code != mailbox.code(other):
        assert confirm(client, other, code).status_code == 400
    # The code of a confirmation does not reset a password.
    request_reset(client, other)
    confirmation = mailbox.to(other)[0]
    if mailbox.code(other, count=2) not in confirmation.text:
        code_of_confirmation = next(w for w in confirmation.text.split() if w.isdigit())
        assert reset(client, other, code_of_confirmation).status_code == 400
    assert reset(client, account, code).status_code == 204


def test_a_reset_changes_the_password_and_closes_every_session(
    client, mailbox, account
):
    mac = sign_in(client, account).json()
    phone = refresh(client, sign_in(client, account).json()).json()
    assert request_reset(client, account).status_code == 202
    assert reset(client, account, mailbox.code(account)).status_code == 204
    assert refresh(client, mac).status_code == 401
    assert refresh(client, phone).status_code == 401
    old = sign_in(client, account)
    assert (old.status_code, old.json()["detail"]) == (401, "Invalid email or password")
    tokens = sign_in(client, account, OTHER)
    assert tokens.status_code == 200
    assert account_id(tokens.json()) == account_id(mac)


def test_a_reset_racing_with_a_renewal_leaves_no_session(client, mailbox, account):
    session = sign_in(client, account).json()
    request_reset(client, account)
    code = mailbox.code(account)
    actions = [
        lambda: refresh(client, session),
        lambda: reset(client, account, code),
    ]
    renewed, changed = in_parallel(2, lambda: actions.pop()())
    if renewed.status_code == 204 or changed.status_code in (200, 401):
        renewed, changed = changed, renewed
    assert changed.status_code == 204
    assert renewed.status_code in (200, 401)
    if renewed.status_code == 200:
        assert refresh(client, renewed.json()).status_code == 401


def test_a_reset_confirms_a_registered_email(client, mailbox, email):
    register(client, email)
    request_reset(client, email)
    letters = mailbox.wait_for(email, count=2)
    assert "восстановление" in letters[1].text
    confirmation = mailbox.to(email)[0].text
    assert reset(client, email, mailbox.code(email, count=2)).status_code == 204
    assert sign_in(client, email, OTHER).status_code == 200
    # The registration is over: neither its password nor its code works any more.
    assert sign_in(client, email).status_code == 401
    code = next(word for word in confirmation.split() if word.isdigit())
    assert confirm(client, email, code).status_code == 400


def test_a_sign_in_overtaken_by_a_reset_opens_no_session(client, mailbox, account):
    request_reset(client, account)
    code = mailbox.code(account)
    verify = accounts.verify_password

    def reset_after_checking(password, digest):
        valid = verify(password, digest)
        patched.stop()
        assert reset(client, account, code).status_code == 204
        return valid

    patched = patch(
        "sso.accounts.service.verify_password", side_effect=reset_after_checking
    )
    patched.start()
    assert sign_in(client, account).status_code == 401


def test_an_unknown_email_costs_the_same_work_and_gets_no_letter(
    client, mailbox, account, clock
):
    unknown = f"{uuid4()}@example.test"

    def statements(action):
        seen = []

        def note(_connection, _cursor, statement, *_):
            seen.append(statement)

        event.listen(Engine, "before_cursor_execute", note)
        try:
            return answer(action()), seen
        finally:
            event.remove(Engine, "before_cursor_execute", note)

    for request in (request_reset, resend, register):
        assert statements(lambda send=request: send(client, account)) == statements(
            lambda send=request: send(client, unknown)
        )
        clock.advance(seconds=61)
    guess = [
        statements(lambda e=email: reset(client, e, "00000x"))
        for email in (account, unknown)
    ]
    assert guess[0] == guess[1]
    # Only the registration writes to an email without an account.
    mailbox.wait_for(unknown, count=1)


def test_a_refused_sign_in_always_checks_two_passwords(client, account):
    registered = f"{uuid4()}@example.test"
    register(client, registered)
    with patch(
        "sso.accounts.service.verify_password", side_effect=accounts.verify_password
    ) as verified:
        for email in (account, registered, "nobody@example.test"):
            verified.reset_mock()
            assert sign_in(client, email, "wrong password").status_code == 401
            assert verified.call_count == 2


def test_a_reset_answers_before_the_mail_service_does(client, mailbox, account):
    mailbox.open.clear()
    assert request_reset(client, account).status_code == 202
    assert mailbox.to(account) == []
    # Sign-in does not wait for the mail service either.
    assert sign_in(client, account).status_code == 200
    mailbox.open.set()
    mailbox.wait_for(account)


def test_a_failed_letter_is_reported_and_can_be_repeated_at_once(
    client, mailbox, account, email, caplog
):
    mailbox.failing = True
    with caplog.at_level(logging.INFO):
        taken, free = register(client, account), register(client, email)
        assert answer(taken) == answer(free)
        assert free.status_code == 503
        # A reset cannot tell of the failure: an unknown email has no letter to fail.
        assert request_reset(client, account).status_code == 202
    mailbox.failing = False
    assert register(client, email).status_code == 202
    assert confirm(client, email, mailbox.code(email)).status_code == 204
    assert email not in caplog.text and account not in caplog.text


def test_failed_letters_do_not_use_up_the_hourly_limit(
    client, mailbox, email, clock, database_url
):
    mailbox.failing = True
    for _ in range(19):
        assert register(client, email).status_code == 503
        clock.advance(seconds=1)
    mailbox.failing = False
    engine = create_engine(database_url)
    with engine.connect() as connection:
        codes = connection.execute(
            text("SELECT digest FROM email_codes WHERE email = :email"),
            {"email": email},
        )
        # Nobody was told these codes, so they cannot be entered or guessed.
        assert set(codes.scalars()) == {None}
    engine.dispose()
    assert register(client, email).status_code == 202
    # But their number is limited too.
    clock.advance(seconds=61)
    assert register(client, email).status_code == 429


def test_a_mail_service_that_hangs_answers_in_time(client, mailbox, email, monkeypatch):
    monkeypatch.setattr("sso.registration.service.DELIVERY_TIMEOUT", 0.2)
    mailbox.open.clear()
    assert register(client, email).status_code == 503
    mailbox.open.set()
    # The next letter does not wait a minute.
    assert register(client, email).status_code == 202


def test_a_stopping_service_sends_the_letters_it_has_promised(
    client, mailbox, database_url, email
):
    emails = [f"{number}-{email}" for number in range(6)]
    for address in emails:
        register(client, address)
    mailbox.letters.clear()
    mailbox.open.clear()
    with TestClient(app_with(database_url, mail=mailbox)) as stopping:
        for address in emails:
            assert request_reset(stopping, address).status_code == 202
        Timer(0.2, mailbox.open.set).start()
    assert sorted(letter.to for letter in mailbox.letters) == sorted(emails)


def test_an_unconfirmed_registration_is_forgotten_in_a_week(
    client, mailbox, email, clock, database_url
):
    register(client, email)
    age = "UPDATE registrations SET requested_at = requested_at - interval '7 days'"
    engine = create_engine(database_url)
    with engine.begin() as connection:
        connection.execute(text(f"{age} WHERE email = :email"), {"email": email})
    assert sign_in(client, email).status_code == 401
    clock.advance(seconds=61)
    assert resend(client, email).status_code == 202
    with engine.connect() as connection:
        rows = connection.execute(
            text("SELECT 1 FROM registrations WHERE email = :email"), {"email": email}
        )
        assert rows.all() == []
    engine.dispose()
    assert len(mailbox.to(email)) == 1


def test_passwords_are_checked_two_at_a_time(client, account, monkeypatch):
    monkeypatch.setattr("sso.core.hashing.LONGEST_WAIT", 30)
    running, most = 0, 0
    lock = Lock()
    verify = accounts._hasher.verify

    def count(*arguments):
        nonlocal running, most
        with lock:
            running += 1
            most = max(most, running)
        try:
            return verify(*arguments)
        finally:
            with lock:
                running -= 1

    with patch.object(accounts._hasher, "verify", side_effect=count):
        statuses = in_parallel(
            8, lambda: sign_in(client, account, "wrong password").status_code
        )
    assert statuses == [401] * 8
    assert most == 2


def test_a_flood_of_sign_ins_does_not_hold_up_the_rest(
    client, mailbox, account, monkeypatch
):
    monkeypatch.setattr("sso.core.hashing.LONGEST_WAIT", 0.3)
    session = sign_in(client, account).json()
    request_reset(client, account)
    code = mailbox.code(account)
    hold = Event()
    verify = accounts.verify_password

    def slow(*arguments):
        hold.wait(10)
        return verify(*arguments)

    unknown = f"{uuid4()}@example.test"
    # More than the threads the other requests share.
    emails = [account, unknown] * 25
    with (
        patch("sso.accounts.service.verify_password", side_effect=slow),
        ThreadPoolExecutor(len(emails)) as pool,
    ):
        flood = [pool.submit(sign_in, client, email, "wrong") for email in emails]
        try:
            assert client.get("/health/ready").status_code == 200
            assert client.get("/.well-known/jwks.json").status_code == 200
            assert refresh(client, session).status_code == 200
            assert reset(client, account, wrong(code)).status_code == 400
            busy = reset(client, account, code)
            assert (busy.status_code, busy.json()) == (503, {"detail": "Too busy"})
            done, held = wait(flood, timeout=2)
        finally:
            hold.set()
        assert len(held) == 2
        assert {answer(refused.result())[:2] for refused in done} == {
            (503, b'{"detail":"Too busy"}')
        }
    # The refusal did not spend the code.
    assert reset(client, account, code).status_code == 204


def test_the_command_creates_an_account_and_ends_its_registration(
    client, mailbox, email, database_url, monkeypatch, capsys
):
    register(client, email)
    monkeypatch.setenv("SSO_DATABASE_URL", database_url)
    monkeypatch.setattr("sys.argv", ["accounts", "--password-stdin", email])
    monkeypatch.setattr("sys.stdin", StringIO("chosen by hand\n"))
    accounts_command.main()
    assert sign_in(client, email, "chosen by hand").status_code == 200
    assert confirm(client, email, mailbox.code(email)).status_code == 400
    monkeypatch.setattr("sys.stdin", StringIO("chosen by hand\n"))
    with pytest.raises(SystemExit):
        accounts_command.main()
    assert "already has an account" in capsys.readouterr().err


def test_without_mail_sign_in_works_and_registration_answers_503(
    client, account, database_url, monkeypatch
):
    monkeypatch.delenv("SSO_MAIL_TRANSPORT", raising=False)
    with TestClient(app_with(database_url)) as without_mail:
        tokens = sign_in(without_mail, account)
        assert tokens.status_code == 200
        assert refresh(without_mail, tokens.json()).status_code == 200
        for refused in (
            register(without_mail, account),
            resend(without_mail, account),
            confirm(without_mail, account, "000000"),
            request_reset(without_mail, account),
            reset(without_mail, account, "000000"),
        ):
            assert (refused.status_code, refused.json()) == (
                503,
                {"detail": "Mail unavailable"},
            )


@pytest.mark.parametrize("length", [7, 8, 1024, 1025])
def test_a_new_password_has_8_to_1024_characters(
    client, mailbox, account, email, length
):
    allowed = 8 <= length <= 1024
    password = "п" * length
    registered = register(client, email, password)
    assert registered.status_code == (202 if allowed else 422)
    assert password not in registered.text
    request_reset(client, account)
    changed = reset(client, account, mailbox.code(account), password)
    assert changed.status_code == (204 if allowed else 422)
    if allowed:
        assert sign_in(client, account, password).status_code == 200


@pytest.mark.parametrize(
    "address",
    [
        "",
        "no-at.example.test",
        "two@example.test,other@example.test",
        "header@example.test\nBcc: other@example.test",
        "Name <name@example.test>",
        "name@localhost",
        "a" * 65 + "@example.test",
        "a..b@example.test",
        ".a@example.test",
        "a.@example.test",
        "a@-example.test",
        "a@example-.test",
        "a@example..test",
        "a@example.1",
    ],
)
def test_only_a_single_plain_address_can_register(client, mailbox, address):
    assert register(client, address).status_code == 422
    assert request_reset(client, address).status_code == 422
    assert mailbox.letters == []


@pytest.mark.parametrize(
    "address",
    [
        "a@b.co",
        "first.last+tag@mail.example-site.test",
        "o'neil_1@xn--e1afmkfd.xn--p1ai",
    ],
)
def test_real_addresses_can_register(client, mailbox, address):
    assert register(client, address).status_code == 202
    assert len(mailbox.to(address)) == 1


def test_the_database_keeps_neither_the_code_nor_the_password(
    client, mailbox, email, database_url
):
    register(client, email)
    code = mailbox.code(email)
    engine = create_engine(database_url)
    try:
        with engine.connect() as connection:
            rows = [
                str(connection.execute(text(query), {"email": email}).one())
                for query in (
                    "SELECT * FROM email_codes WHERE email = :email",
                    "SELECT * FROM registrations WHERE email = :email",
                )
            ]
    finally:
        engine.dispose()
    assert code not in rows[0].replace(email, "").split("'")
    assert PASSWORD not in rows[1]
