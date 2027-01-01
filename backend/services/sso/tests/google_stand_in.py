"""
A stand-in for Google: the addresses of its OpenID Connect server flow, with people made up here.
The tests start it in their process, the stand as a program:

    python google_stand_in.py

It takes SSO_GOOGLE_CLIENT_ID and SSO_GOOGLE_CLIENT_SECRET, as sso does, and prints its address for
SSO_GOOGLE_STAND_IN. Who signs in is chosen on its page, or by parameters added to the address sso
gives to the app: `&person=gmail`. `sub`, `email`, `hd` and `email_verified` change the person,
`fault` spoils the answer.
"""

import base64
import hashlib
import html
import json
import os
import secrets
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt.algorithms import RSAAlgorithm

ISSUER = "https://accounts.google.com"

PEOPLE = {
    "gmail": {
        "sub": "100000000000000000001",
        "email": "anna@gmail.com",
        "email_verified": True,
    },
    "workspace": {
        "sub": "100000000000000000002",
        "email": "boris@company.test",
        "email_verified": True,
        "hd": "company.test",
    },
    "workspace-unverified": {
        "sub": "100000000000000000003",
        "email": "vera@company.test",
        "email_verified": False,
        "hd": "company.test",
    },
    "other": {
        "sub": "100000000000000000004",
        "email": "gleb@mail.test",
        "email_verified": True,
    },
    "other-unverified": {
        "sub": "100000000000000000005",
        "email": "dina@mail.test",
        "email_verified": False,
    },
}
TITLES = {
    "gmail": "Gmail",
    "workspace": "Google Workspace",
    "workspace-unverified": "Workspace, email не подтверждён",
    "other": "Google с другой почтой",
    "other-unverified": "Другая почта, email не подтверждён",
}
# `refusal` is what Google sends when the person cancels; the others fail in the exchange of the code.
FAULTS = (
    "refusal",
    "failure",
    "no-token",
    "aud",
    "iss",
    "nonce",
    "no-nonce",
    "expired",
    "key",
    "unsigned",
    "azp",
)


def signing_key():
    return rsa.generate_private_key(65537, 2048)


class GoogleStandIn(ThreadingHTTPServer):
    def __init__(self, client_id: str, client_secret: str, port: int = 0):
        self.client_id = client_id
        self.client_secret = client_secret
        self.key = signing_key()
        self.codes: dict[str, dict] = {}
        # What was handed out, for the tests that look for it in the log and the database.
        self.issued: list[str] = []
        super().__init__(("127.0.0.1", port), StandInRequest)
        self.url = f"http://127.0.0.1:{self.server_address[1]}"

    def id_token(self, grant: dict) -> str:
        now = int(time.time())
        claims = {
            "iss": ISSUER,
            "aud": self.client_id,
            "azp": self.client_id,
            "iat": now,
            "exp": now + 3600,
            "nonce": grant["nonce"],
            **grant["person"],
        }
        fault, key = grant["fault"], self.key
        match fault:
            case "aud":
                claims["aud"] = "another-client"
            case "azp":
                claims["azp"] = "another-client"
            case "iss":
                claims["iss"] = "https://accounts.example.test"
            case "nonce":
                claims["nonce"] = "another-nonce"
            case "no-nonce":
                del claims["nonce"]
            case "expired":
                claims |= {"iat": now - 7200, "exp": now - 3600}
            case "key":
                key = signing_key()
            case "unsigned":
                return jwt.encode(claims, "", algorithm="none")
        return jwt.encode(claims, key, algorithm="RS256", headers={"kid": "stand-in"})


class StandInRequest(BaseHTTPRequestHandler):
    @property
    def google(self) -> GoogleStandIn:
        assert isinstance(self.server, GoogleStandIn)
        return self.server

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/oauth2/v3/certs":
            key = json.loads(RSAAlgorithm.to_jwk(self.google.key.public_key()))
            key |= {"kid": "stand-in", "use": "sig", "alg": "RS256"}
            self.answer_json(200, {"keys": [key]})
        elif url.path == "/o/oauth2/v2/auth":
            self.authorize({k: v[-1] for k, v in parse_qs(url.query).items()})
        else:
            self.answer_json(404, {"error": "not_found"})

    def authorize(self, asked: dict[str, str]):
        expected = {
            "client_id": self.google.client_id,
            "response_type": "code",
            "scope": "openid email profile",
            "code_challenge_method": "S256",
        }
        wrong = [name for name, value in expected.items() if asked.get(name) != value]
        wrong += [
            name
            for name in ("redirect_uri", "state", "nonce", "code_challenge")
            if not asked.get(name)
        ]
        if wrong:
            self.answer_page(400, f"<p>Неверный запрос: {', '.join(wrong)}</p>")
            return
        name, fault = asked.get("person"), asked.get("fault", "")
        if name is None and not fault:
            self.answer_page(200, self.choices())
            return
        answer = {"state": asked["state"], "iss": ISSUER}
        if fault == "refusal":
            answer["error"] = "access_denied"
        else:
            person = dict(PEOPLE[name or "gmail"])
            for claim in ("sub", "email", "hd"):
                if claim in asked:
                    person[claim] = asked[claim]
            if "email_verified" in asked:
                person["email_verified"] = asked["email_verified"] == "true"
            if asked.get("email") == "none":
                del person["email"], person["email_verified"]
            answer["code"] = "4/" + secrets.token_urlsafe(32)
            self.google.issued.append(answer["code"])
            self.google.codes[answer["code"]] = {
                "person": person,
                "fault": fault,
                "nonce": asked["nonce"],
                "redirect_uri": asked["redirect_uri"],
                "code_challenge": asked["code_challenge"],
            }
        self.send_response(302)
        self.send_header("Location", f"{asked['redirect_uri']}?{urlencode(answer)}")
        self.end_headers()

    def choices(self) -> str:
        def link(added: str, title: str) -> str:
            return (
                f'<li><a href="{html.escape(self.path)}&amp;{added}">{title}</a></li>'
            )

        people = "".join(
            link(f"person={name}", f"{TITLES[name]}: {person['email']}")
            for name, person in PEOPLE.items()
        )
        return (
            f"<ul>{people}</ul><ul>{link('fault=refusal', 'Отмена')}"
            f"{link('fault=failure', 'Сбой Google')}</ul>"
        )

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"])).decode()
        asked = {k: v[-1] for k, v in parse_qs(body).items()}
        if urlsplit(self.path).path != "/token":
            self.answer_json(404, {"error": "not_found"})
            return
        if (asked.get("client_id"), asked.get("client_secret")) != (
            self.google.client_id,
            self.google.client_secret,
        ):
            self.answer_json(401, {"error": "invalid_client"})
            return
        grant = self.google.codes.pop(asked.get("code", ""), None)
        challenge = base64.urlsafe_b64encode(
            hashlib.sha256(asked.get("code_verifier", "").encode()).digest()
        ).rstrip(b"=")
        if (
            grant is None
            or asked.get("grant_type") != "authorization_code"
            or asked.get("redirect_uri") != grant["redirect_uri"]
            or challenge.decode() != grant["code_challenge"]
        ):
            self.answer_json(400, {"error": "invalid_grant"})
            return
        if grant["fault"] == "failure":
            self.answer_json(500, {"error": "server_error"})
            return
        answer = {
            "access_token": "ya29." + secrets.token_urlsafe(32),
            "expires_in": 3599,
            "scope": "openid email profile",
            "token_type": "Bearer",
        }
        if grant["fault"] != "no-token":
            answer["id_token"] = self.google.id_token(grant)
            self.google.issued.append(answer["id_token"])
        self.google.issued.append(answer["access_token"])
        self.answer_json(200, answer)

    def answer_json(self, status: int, body: dict):
        self.answer(status, "application/json", json.dumps(body))

    def answer_page(self, status: int, content: str):
        page = (
            '<!doctype html><html lang="ru"><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width">'
            f"<title>Подставной Google</title><h1>Подставной Google</h1>{content}</html>"
        )
        self.answer(status, "text/html; charset=utf-8", page)

    def answer(self, status: int, kind: str, body: str):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format, *args):
        pass


def main() -> None:
    server = GoogleStandIn(
        os.environ["SSO_GOOGLE_CLIENT_ID"], os.environ["SSO_GOOGLE_CLIENT_SECRET"]
    )
    print(server.url, flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
