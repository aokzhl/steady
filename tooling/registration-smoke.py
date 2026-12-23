"""Register an account and reset its password over HTTPS with the codes Mailpit received."""

import json
import os
import re
import time
from importlib import import_module
from urllib.parse import quote
from urllib.request import urlopen
from uuid import uuid4

contract = import_module("session-contract-smoke")
sso, focus, mail = contract.sso, contract.focus, os.environ["STEADY_MAIL_ORIGIN"]
client = contract.build_opener()


def post(path, body, *, status):
    return contract.call(client, "POST", sso + path, body=body, status=status)[0]


def letters_to(email):
    query = quote(f'to:"{email}"')
    with urlopen(f"{mail}/api/v1/search?query={query}", timeout=5) as response:
        return json.load(response)["messages"]


def letter(email, subject):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        found = [item for item in letters_to(email) if item["Subject"] == subject]
        if found:
            [message] = found
            with urlopen(
                f"{mail}/api/v1/message/{message['ID']}", timeout=5
            ) as response:
                return json.load(response)["Text"]
        time.sleep(0.1)
    raise AssertionError(f"No letter «{subject}»")


def code(email, subject):
    [value] = re.findall(
        r"^\d{6}$", letter(email, subject).replace("\r", ""), re.MULTILINE
    )
    return value


def signed_in(email, password):
    tokens = json.loads(
        post("/sessions", {"email": email, "password": password}, status=200)
    )
    account = contract.call(
        client,
        "GET",
        focus + "/account",
        headers={"Authorization": "Bearer " + tokens["access_token"]},
    )[0]
    return json.loads(account), tokens


def run():
    email = f"{uuid4()}@example.test"
    password, new_password = uuid4().hex, uuid4().hex
    login = {"email": email, "password": password}
    assert post("/accounts", login, status=202) == b""
    # A second letter within a minute is refused.
    post("/accounts/confirmation/code", {"email": email}, status=429)
    refusal = json.loads(post("/sessions", login, status=403))
    assert refusal == {"detail": "email_not_confirmed"}
    confirmation = {**login, "code": code(email, "Подтвердите email в Steady")}
    post("/accounts/confirmation", confirmation, status=204)
    post("/accounts/confirmation", confirmation, status=400)
    account, tokens = signed_in(email, password)
    assert account["email"] == email

    unknown = f"{uuid4()}@example.test"
    for address in (email, unknown):
        assert post("/password-resets", {"email": address}, status=202) == b""
    reset = {
        "email": email,
        "password": new_password,
        "code": code(email, "Восстановление пароля Steady"),
    }
    post("/password-resets/confirmation", reset, status=204)
    post("/sessions", login, status=401)
    contract.native_refresh(client, tokens["refresh_token"], status=401)
    # Focus takes the token issued before the reset until its ten minutes end.
    contract.call(
        client,
        "GET",
        focus + "/account",
        headers={"Authorization": "Bearer " + tokens["access_token"]},
    )
    assert signed_in(email, new_password)[0] == account

    taken = contract.login["email"]
    assert (
        post("/accounts", {"email": taken, "password": new_password}, status=202) == b""
    )
    assert "аккаунт уже есть" in letter(taken, "У вас уже есть аккаунт Steady")
    assert letters_to(unknown) == []
    print("Registration and password reset passed over HTTPS with letters in Mailpit.")


if __name__ == "__main__":
    run()
