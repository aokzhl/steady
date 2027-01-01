"""An app of Steady that signs in through Google, for the tests."""

import base64
import hashlib
import html
import re
import secrets
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

import jwt
from conftest import ISSUER
from fastapi.testclient import TestClient

PASSWORD = "first password"

RETURN_ADDRESSES = {
    "mac": "app.steady.desktop:/sign-in",
    "iphone": "app.steady.mobile:/sign-in",
    "android": "app.steady.mobile:/sign-in",
}


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

    def http_error_302(self, req, fp, code, msg, headers):
        return fp


class App:
    """An app of Steady on one device, and the browser it opens."""

    def __init__(self, client: TestClient, name: str = "iphone"):
        self.client = client
        self.name = name
        self.verifier = secrets.token_urlsafe(32)

    @property
    def challenge(self) -> str:
        digest = hashlib.sha256(self.verifier.encode()).digest()
        return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()

    def start(self) -> str:
        return self._started("/sign-in/google/start")

    def start_linking(self, refresh_token: str) -> str:
        return self._started(
            "/account/sign-in-methods/google/start", refresh_token=refresh_token
        )

    def _started(self, path: str, **form) -> str:
        form |= {"app": self.name, "code_challenge": self.challenge}
        started = self.client.post(path, json=form)
        assert started.status_code == 200, started.text
        return started.json()["authorization_url"]

    def ask_google(self, address: str, **person) -> str:
        """The address Google sends the browser to, as sso sees it."""
        with build_opener(NoRedirects).open(
            f"{address}&{urlencode(person)}"
        ) as response:
            returned = response.headers["Location"]
        assert returned.startswith(f"{ISSUER}/sign-in/google/callback?")
        return returned.removeprefix(ISSUER)

    def come_back(self, callback: str) -> str:
        """The code the app gets from the browser."""
        response = self.client.get(callback, follow_redirects=False)
        if self.name == "mac":
            assert response.status_code == 200, response.text
            [target] = re.findall(r'content="0;url=([^"]+)"', response.text)
            address = urlsplit(html.unescape(target))
        else:
            assert response.status_code == 303, response.text
            address = urlsplit(response.headers["Location"])
        assert f"{address.scheme}:{address.path}" == RETURN_ADDRESSES[self.name]
        [(name, [code])] = parse_qs(address.query).items()
        assert name == "code"
        return code

    def redeem(self, code: str, verifier: str | None = None):
        return self.client.post(
            "/sign-in/result",
            json={"code": code, "code_verifier": verifier or self.verifier},
        )

    def sign_in(self, **person):
        return self.redeem(self.come_back(self.ask_google(self.start(), **person)))

    def link(self, refresh_token: str, **person):
        address = self.ask_google(self.start_linking(refresh_token), **person)
        return self.redeem(self.come_back(address))

    def create(self, pending: str):
        return self.client.post("/sign-in/account", json={"pending": pending})

    def request_email_code(self, pending: str):
        return self.client.post("/sign-in/email-code", json={"pending": pending})

    def confirm_email(self, pending: str, code: str):
        return self.client.post(
            "/sign-in/email-code/confirmation", json={"pending": pending, "code": code}
        )

    def link_pending(self, pending: str, refresh_token: str):
        return self.client.post(
            "/account/sign-in-methods",
            json={"pending": pending, "refresh_token": refresh_token},
        )

    def unlink(self, refresh_token: str):
        return self.client.post(
            "/account/sign-in-methods/google/removal",
            json={"refresh_token": refresh_token},
        )

    def methods(self, tokens: dict):
        """The email of the account, and the email of each way to sign in."""
        response = self.client.get(
            "/account/sign-in-methods",
            headers={"Authorization": "Bearer " + tokens["access_token"]},
        )
        assert response.status_code == 200, response.text
        answer = response.json()
        return answer["email"], {
            method["kind"]: method.get("email") for method in answer["methods"]
        }


def subject() -> str:
    return str(secrets.randbelow(10**21))


def gmail() -> dict:
    """A new person with Gmail."""
    number = subject()
    return {"person": "gmail", "sub": number, "email": f"p{number}@gmail.com"}


def workspace(*, verified: bool = True) -> dict:
    """A new person of a Google Workspace."""
    number = subject()
    name = "workspace" if verified else "workspace-unverified"
    return {"person": name, "sub": number, "email": f"p{number}@company.test"}


def other_email(*, verified: bool = True) -> dict:
    """A new person of Google whose email is of somebody else's service."""
    number = subject()
    name = "other" if verified else "other-unverified"
    return {"person": name, "sub": number, "email": f"p{number}@mail.test"}


def account_id(tokens) -> str:
    return jwt.decode(tokens["access_token"], options={"verify_signature": False})[
        "sub"
    ]


def refused(response) -> tuple[int, str]:
    assert response.headers["cache-control"] == "no-store"
    return response.status_code, response.json()["detail"]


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
