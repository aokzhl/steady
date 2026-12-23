import hashlib
import hmac
import json
import os
import secrets
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Literal
from uuid import uuid4

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPrivateKey
from fastapi import APIRouter, HTTPException, Request, Response
from jwt.algorithms import RSAAlgorithm
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session

from sso.accounts import EmailNotConfirmed, authenticate
from sso.hashing import hashing
from sso.models import Account, DeviceSession, SpentRefreshToken

router = APIRouter()
ACCESS_LIFETIME = timedelta(minutes=10)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("ascii")).hexdigest()


class PublicSigningKey(BaseModel):
    kty: Literal["RSA"] = "RSA"
    kid: str = Field(min_length=1)
    alg: Literal["RS256"] = "RS256"
    use: Literal["sig"] = "sig"
    n: str
    e: str


class SigningKeys(BaseModel):
    keys: list[PublicSigningKey]


class ErrorDetail(BaseModel):
    detail: str


class SigningKey:
    def __init__(self, path: str):
        self._load(Path(path).read_bytes())

    @classmethod
    def from_pem(cls, data: bytes) -> "SigningKey":
        signing_key = cls.__new__(cls)
        signing_key._load(data)
        return signing_key

    def _load(self, data: bytes) -> None:
        key = serialization.load_pem_private_key(data, password=None)
        if not isinstance(key, RSAPrivateKey) or key.key_size < 2048:
            raise ValueError("Expected RSA signing key of at least 2048 bits")
        self.private = key
        public = key.public_key()
        self.kid = hashlib.sha256(
            public.public_bytes(
                serialization.Encoding.DER,
                serialization.PublicFormat.SubjectPublicKeyInfo,
            )
        ).hexdigest()
        self.jwk = PublicSigningKey.model_validate(
            {**json.loads(RSAAlgorithm.to_jwk(public)), "kid": self.kid}
        )

    def derived_secret(self, label: bytes) -> bytes:
        """A secret for another use that stays the same for as long as the key does."""
        der = self.private.private_bytes(
            serialization.Encoding.DER,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
        return hmac.new(der, label, hashlib.sha256).digest()


def signer(request: Request) -> SigningKey:
    key = request.app.state.signer
    if key is None:
        raise HTTPException(503, "Signing key unavailable")
    return key


@router.get(
    "/.well-known/jwks.json",
    operation_id="getSigningKeys",
    responses={503: {"model": ErrorDetail}},
)
def signing_keys(request: Request) -> SigningKeys:
    keys = [signer(request).jwk]
    # Operators can publish the next or previous PUBLIC keys during a rollover.
    extra = os.environ.get("SSO_ADDITIONAL_JWKS_FILE")
    if extra:
        for entry in json.loads(Path(extra).read_text())["keys"]:
            public = jwt.PyJWK.from_dict(entry, algorithm="RS256").key
            if isinstance(public, RSAPrivateKey):
                raise ValueError("Expected public verification keys")
            keys.append(
                PublicSigningKey(
                    **dict(json.loads(RSAAlgorithm.to_jwk(public)), kid=entry["kid"])
                )
            )
    return SigningKeys(keys=keys)


EMAIL_NOT_CONFIRMED = "email_not_confirmed"


class EmailNotConfirmedDetail(BaseModel):
    detail: Literal["email_not_confirmed"]


class SignIn(BaseModel):
    email: str = Field(min_length=1, max_length=320)
    password: SecretStr = Field(min_length=1, max_length=1024)


class Tokens(BaseModel):
    access_token: str
    refresh_token: str
    token_type: Literal["Bearer"] = "Bearer"
    expires_in: int = int(ACCESS_LIFETIME.total_seconds())


SESSION_LIFETIME = timedelta(days=30)


def issue_tokens(
    key: SigningKey, issuer: str, account: Account, now: datetime
) -> Tokens:
    access = jwt.encode(
        {
            "iss": issuer,
            "sub": str(account.id),
            "aud": "steady-focus",
            "email": account.email,
            "exp": now + ACCESS_LIFETIME,
            "iat": now,
            "jti": str(uuid4()),
        },
        key.private,
        algorithm="RS256",
        headers={"kid": key.kid, "typ": "at+jwt"},
    )
    return Tokens(access_token=access, refresh_token=secrets.token_urlsafe(32))


def start_session(form: SignIn, request: Request) -> Tokens:
    engine: Engine = request.app.state.database
    key = signer(request)
    denied = HTTPException(
        401, "Invalid email or password", headers={"Cache-Control": "no-store"}
    )
    try:
        account = authenticate(engine, form.email, form.password.get_secret_value())
    except EmailNotConfirmed:
        raise HTTPException(
            403, EMAIL_NOT_CONFIRMED, headers={"Cache-Control": "no-store"}
        ) from None
    if account is None:
        raise denied
    now = datetime.now(UTC)
    tokens = issue_tokens(key, request.app.state.issuer, account, now)
    with Session(engine) as db, db.begin():
        # A password reset may have closed the sessions since the password was checked.
        current = db.scalar(
            select(Account.password_hash)
            .where(Account.id == account.id)
            .with_for_update(read=True)
        )
        if current != account.password_hash:
            raise denied
        db.add(
            DeviceSession(
                id=uuid4(),
                account_id=account.id,
                transport="native",
                refresh_digest=digest(tokens.refresh_token),
                expires_at=now + SESSION_LIFETIME,
            )
        )
    return tokens


@router.post(
    "/sessions",
    operation_id="signIn",
    responses={
        401: {"model": ErrorDetail},
        403: {
            "model": EmailNotConfirmedDetail,
            "description": "The password is right, the email is not confirmed yet.",
        },
        422: {"model": ErrorDetail},
        503: {"model": ErrorDetail},
    },
)
async def sign_in(form: SignIn, request: Request, response: Response) -> Tokens:
    response.headers["Cache-Control"] = "no-store"
    return await hashing(request).run(start_session, form, request)


class NativeRefresh(BaseModel):
    refresh_token: SecretStr = Field(min_length=1, max_length=256)


def rotate_session(value: str, request: Request) -> Tokens:
    denied = HTTPException(
        401, "Invalid refresh token", headers={"Cache-Control": "no-store"}
    )
    if not value.isascii() or not 1 <= len(value) <= 256:
        raise denied
    presented = digest(value)
    key = signer(request)
    with Session(request.app.state.database) as db, db.begin():
        current = db.scalar(
            select(DeviceSession)
            .where(
                DeviceSession.refresh_digest == presented,
                DeviceSession.transport == "native",
            )
            .with_for_update()
        )
        now = datetime.now(UTC)
        if current is None:
            # At READ COMMITTED this query sees a concurrent rotation after the lock wait.
            spent_session = select(SpentRefreshToken.session_id).where(
                SpentRefreshToken.digest == presented
            )
            db.execute(delete(DeviceSession).where(DeviceSession.id.in_(spent_session)))
        elif current.expires_at <= now:
            db.delete(current)
        else:
            account = db.get_one(Account, current.account_id)
            issued = issue_tokens(key, request.app.state.issuer, account, now)
            db.add(SpentRefreshToken(digest=presented, session_id=current.id))
            current.refresh_digest = digest(issued.refresh_token)
            current.expires_at = now + SESSION_LIFETIME
            return issued
    # Commit revocation before signaling the refusal to the caller.
    raise denied


@router.post(
    "/sessions/refresh",
    operation_id="refreshNativeSession",
    responses={
        401: {"model": ErrorDetail},
        422: {"model": ErrorDetail},
        503: {"model": ErrorDetail},
    },
)
def native_refresh(form: NativeRefresh, request: Request, response: Response) -> Tokens:
    response.headers["Cache-Control"] = "no-store"
    return rotate_session(form.refresh_token.get_secret_value(), request)


@router.post(
    "/sessions/logout",
    operation_id="logoutNativeSession",
    status_code=204,
    response_class=Response,
    responses={
        204: {
            "description": "The presented token cannot renew a native session.",
            "headers": {
                "Cache-Control": {"required": True, "schema": {"const": "no-store"}}
            },
        },
        422: {"model": ErrorDetail},
    },
)
def native_logout(form: NativeRefresh, request: Request) -> Response:
    """Revoke one native session using its current or any previously spent refresh token."""
    value = form.refresh_token.get_secret_value()
    if value.isascii():
        presented = digest(value)
        revoke = delete(DeviceSession).where(DeviceSession.transport == "native")
        engine: Engine = request.app.state.database
        with engine.begin() as connection:
            current = connection.execute(
                revoke.where(DeviceSession.refresh_digest == presented)
            )
            if current.rowcount == 0:
                # A concurrent rotation may have committed while DELETE waited.
                # Read spent tokens in a new READ COMMITTED statement snapshot.
                spent = select(SpentRefreshToken.session_id).where(
                    SpentRefreshToken.digest == presented
                )
                connection.execute(revoke.where(DeviceSession.id.in_(spent)))
    return Response(status_code=204, headers={"Cache-Control": "no-store"})
