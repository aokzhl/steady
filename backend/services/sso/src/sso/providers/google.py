"""
Google as an OpenID Connect provider, server flow:
https://developers.google.com/identity/openid-connect/openid-connect
"""

import hmac
import json
import logging
from dataclasses import dataclass
from http.client import HTTPException as HttpProtocolError
from typing import Any
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, build_opener

import jwt

from sso.core import settings
from sso.core.http import NoRedirects
from sso.providers.proofs import code_challenge
from sso.providers.provider import (
    BrowserRequest,
    Person,
    ProviderFailure,
    ProviderName,
)
from sso.registration.schemas import plain_address

log = logging.getLogger("sso.providers")

ISSUERS = ["https://accounts.google.com", "accounts.google.com"]
# Seconds the clocks of Google and sso may differ.
LEEWAY = 60
TIMEOUT = 5


@dataclass(frozen=True)
class Addresses:
    browser: str
    token: str
    keys: str


# As in https://accounts.google.com/.well-known/openid-configuration.
GOOGLE = Addresses(
    browser="https://accounts.google.com/o/oauth2/v2/auth",
    token="https://oauth2.googleapis.com/token",
    keys="https://www.googleapis.com/oauth2/v3/certs",
)


def stand_in(address: str) -> Addresses:
    address = address.rstrip("/")
    return Addresses(
        browser=f"{address}/o/oauth2/v2/auth",
        token=f"{address}/token",
        keys=f"{address}/oauth2/v3/certs",
    )


class Google:
    name: ProviderName = "google"

    def __init__(
        self,
        client_id: str,
        client_secret: str,
        callback: str,
        addresses: Addresses = GOOGLE,
    ):
        self._client_id = client_id
        self._client_secret = client_secret
        self._callback = callback
        self._addresses = addresses
        self._opener = build_opener(NoRedirects)
        self._keys = jwt.PyJWKClient(addresses.keys, timeout=TIMEOUT)

    def address(self, request: BrowserRequest) -> str:
        asked = {
            "client_id": self._client_id,
            "response_type": "code",
            "scope": "openid email profile",
            "redirect_uri": self._callback,
            "state": request.state,
            "nonce": request.nonce,
            "code_challenge": code_challenge(request.verifier),
            "code_challenge_method": "S256",
            # Without it a browser with one person of Google never asks, and a wrong one cannot be
            # changed on the second try.
            "prompt": "select_account",
        }
        return f"{self._addresses.browser}?{urlencode(asked)}"

    def person(self, code: str, nonce: str, verifier: str) -> Person:
        claims = self._verified(self._id_token(code, verifier), nonce)
        email = usable_email(claims.get("email"))
        return Person(
            subject=claims["sub"],
            email=email,
            vouches_for_email=email is not None and vouches_for(email, claims),
        )

    def _id_token(self, code: str, verifier: str) -> str:
        request = Request(
            self._addresses.token,
            method="POST",
            data=urlencode(
                {
                    "grant_type": "authorization_code",
                    "code": code,
                    "client_id": self._client_id,
                    "client_secret": self._client_secret,
                    "redirect_uri": self._callback,
                    "code_verifier": verifier,
                }
            ).encode(),
        )
        try:
            with self._opener.open(request, timeout=TIMEOUT) as response:
                # The access token beside it is of no use to Steady and is dropped here.
                token = json.loads(response.read(100_000))["id_token"]
        except HTTPError as error:
            with error:
                raise ProviderFailure(
                    f"The exchange of the code: {error.code} {refusal_name(error)}"
                ) from None
        except (OSError, HttpProtocolError, ValueError, KeyError, TypeError) as error:
            raise ProviderFailure(
                f"The exchange of the code: {type(error).__name__}"
            ) from None
        if not isinstance(token, str):
            raise ProviderFailure("The exchange of the code: no ID token")
        return token

    def _verified(self, token: str, nonce: str) -> dict[str, Any]:
        """https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation"""
        try:
            claims = jwt.decode(
                token,
                self._keys.get_signing_key_from_jwt(token),
                algorithms=["RS256"],
                audience=self._client_id,
                issuer=ISSUERS,
                leeway=LEEWAY,
                options={
                    "require": ["iss", "aud", "sub", "iat", "exp", "nonce"],
                    "strict_aud": True,
                },
            )
        except (jwt.PyJWTError, OSError, ValueError) as error:
            raise ProviderFailure(f"The ID token: {type(error).__name__}") from None
        if not hmac.compare_digest(str(claims["nonce"]).encode(), nonce.encode()):
            raise ProviderFailure("The ID token: another nonce")
        if claims.get("azp", self._client_id) != self._client_id:
            raise ProviderFailure("The ID token: another authorized party")
        if not claims["sub"]:
            raise ProviderFailure("The ID token: no subject")
        return claims


def refusal_name(error: HTTPError) -> str:
    # Only the name: the description may quote the request.
    try:
        name = json.loads(error.read(10_000))["error"]
    except (ValueError, KeyError, TypeError, OSError, HttpProtocolError):
        return "unknown"
    return name if isinstance(name, str) and name.isidentifier() else "unknown"


def usable_email(claim: object) -> str | None:
    # Folding the case turns some letters of other alphabets into Latin ones: another address.
    if not isinstance(claim, str) or not claim.isascii():
        return None
    try:
        return plain_address(claim)
    except ValueError:
        return None


def vouches_for(email: str, claims: dict[str, Any]) -> bool:
    """
    Google answers for Gmail and for Workspace. Any other address it has checked once at most, and
    it may have another owner by now:
    https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
    """
    if email.endswith("@gmail.com"):
        return True
    return bool(claims.get("hd")) and claims.get("email_verified") in (True, "true")


def is_local(issuer: str) -> bool:
    """Whether the issuer is a name nobody can own on the internet (RFC 6761)."""
    host = urlsplit(issuer).hostname or ""
    return host in ("localhost", "127.0.0.1") or host.endswith(".test")


def configured_google(issuer: str) -> Google | None:
    """
    None when sign-in through Google is off. Incomplete settings turn it off instead of stopping the
    service, as they do with mail.
    """
    client_id, client_secret = (
        settings.google_client_id(),
        settings.google_client_secret(),
    )
    if not client_id and not client_secret:
        return None
    if not client_id or not client_secret:
        log.error(
            "Google is off: set SSO_GOOGLE_CLIENT_ID and SSO_GOOGLE_CLIENT_SECRET"
        )
        return None
    callback = f"{issuer.rstrip('/')}/sign-in/google/callback"
    address = settings.google_stand_in()
    if not address:
        return Google(client_id, client_secret, callback)
    # Whoever answers in place of Google can sign in as anybody. Production cannot pass for a local
    # service: its issuer is in every token, and the other services check it.
    if not is_local(issuer):
        log.error(
            "Google is off: SSO_GOOGLE_STAND_IN is only for an SSO_ISSUER on localhost or in .test"
        )
        return None
    return Google(client_id, client_secret, callback, stand_in(address))
