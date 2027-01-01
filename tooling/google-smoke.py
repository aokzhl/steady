"""Sign in through the stand-in for Google over HTTPS, as an app and its browser do."""

import base64
import hashlib
import html
import json
import re
import secrets
import sys
from importlib import import_module
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener
from uuid import uuid4

contract = import_module("session-contract-smoke")
registration = import_module("registration-smoke")
sso, client = contract.sso, contract.build_opener()


class NoRedirects(HTTPRedirectHandler):
    def http_error_302(self, req, fp, code, msg, headers):
        return fp

    http_error_303 = http_error_302


browser = build_opener(NoRedirects)


def post(path, body, *, status=200):
    answer = contract.call(client, "POST", sso + path, body=body, status=status)[0]
    return json.loads(answer) if answer else None


def through_google(start, app, **choice):
    """The outcome in the app, after the browser has been at Google and back."""
    verifier = secrets.token_urlsafe(32)
    digest = hashlib.sha256(verifier.encode()).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
    path, form = start
    address = post(path, {**form, "app": app, "code_challenge": challenge})[
        "authorization_url"
    ]
    with browser.open(address) as page:
        assert "Подставной Google" in page.read().decode()
    chosen = "".join(f"&{name}={value}" for name, value in choice.items())
    with browser.open(address + chosen) as response:
        callback = response.headers["Location"]
    assert callback.startswith(f"{sso}/sign-in/google/callback?"), callback
    with browser.open(callback) as response:
        if app == "mac":
            page = response.read().decode()
            target = html.unescape(re.search(r'content="0;url=([^"]+)"', page)[1])
            assert target.startswith("app.steady.desktop:/sign-in?code=")
        else:
            target = response.headers["Location"]
            assert target.startswith("app.steady.mobile:/sign-in?code=")
    [code] = parse_qs(urlsplit(target).query)["code"]
    return code, {"code": code, "code_verifier": verifier}


SIGN_IN = ("/sign-in/google/start", {})


def run():
    number = uuid4().int % 10**20
    gmail = {"person": "gmail", "sub": number, "email": f"p{number}@gmail.com"}
    _, redeemed = through_google(SIGN_IN, "mac", **gmail)
    question = post("/sign-in/result", redeemed)
    assert question["outcome"] == "account_missing", question
    created = post("/sign-in/account", {"pending": question["pending"]})["tokens"]

    _, redeemed = through_google(SIGN_IN, "android", **gmail)
    phone = post("/sign-in/result", redeemed)["tokens"]
    assert post("/sign-in/result", redeemed, status=400) == {
        "detail": "invalid_sign_in"
    }
    accounts = [
        json.loads(
            contract.call(
                client,
                "GET",
                contract.focus + "/account",
                headers={"Authorization": "Bearer " + tokens["access_token"]},
            )[0]
        )
        for tokens in (created, phone)
    ]
    assert accounts[0] == accounts[1] and accounts[0]["email"] == gmail["email"]

    # The account of the stand gets a Google with another email, then loses it.
    session = post("/sessions", contract.login)
    other = {
        "person": "other",
        "sub": number + 1,
        "email": f"o{number}@mail.test",
    }
    code, redeemed = through_google(SIGN_IN, "iphone", **other)
    question = post("/sign-in/result", redeemed)
    assert question["outcome"] == "email_code_required", question
    post("/sign-in/email-code", {"pending": question["pending"]}, status=202)
    digits = registration.code(other["email"], "Код для входа в Steady через Google")
    confirmed = post(
        "/sign-in/email-code/confirmation",
        {"pending": question["pending"], "code": digits},
    )
    assert confirmed["outcome"] == "account_missing", confirmed
    token = {"refresh_token": session["refresh_token"]}
    post(
        "/account/sign-in-methods",
        {**token, "pending": question["pending"]},
        status=204,
    )
    registration.letter(contract.login["email"], "К аккаунту Steady привязан Google")
    post("/account/sign-in-methods/google/removal", token, status=204)
    registration.letter(contract.login["email"], "Google отвязан от аккаунта Steady")
    post("/sessions/refresh", token)

    start = (
        "/account/sign-in-methods/google/start",
        {"refresh_token": phone["refresh_token"]},
    )
    _, redeemed = through_google(start, "android", **gmail)
    assert post("/sign-in/result", redeemed) == {"outcome": "linked"}

    log = Path(sys.argv[1]).read_text()
    assert "/sign-in/google/callback" in log
    for secret in (code, "state=", "code=", "stand-secret"):
        assert secret not in log
    print("Sign-in through Google passed over HTTPS with the stand-in and its letters.")


if __name__ == "__main__":
    run()
