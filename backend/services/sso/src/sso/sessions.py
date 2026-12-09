import hashlib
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
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from sso.accounts import authenticate
from sso.models import DeviceSession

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
        key = serialization.load_pem_private_key(Path(path).read_bytes(), password=None)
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


class SignIn(BaseModel):
    email: str = Field(min_length=1, max_length=320)
    password: SecretStr = Field(min_length=1, max_length=1024)


class Tokens(BaseModel):
    access_token: str
    refresh_token: str
    token_type: Literal["Bearer"] = "Bearer"
    expires_in: int = int(ACCESS_LIFETIME.total_seconds())


@router.post(
    "/sessions",
    operation_id="signIn",
    responses={
        401: {"model": ErrorDetail},
        422: {"model": ErrorDetail},
        503: {"model": ErrorDetail},
    },
)
def sign_in(form: SignIn, request: Request, response: Response) -> Tokens:
    engine: Engine = request.app.state.database
    key = signer(request)
    account = authenticate(engine, form.email, form.password.get_secret_value())
    if account is None:
        raise HTTPException(
            401, "Invalid email or password", headers={"Cache-Control": "no-store"}
        )
    with Session(engine) as db, db.begin():
        now = datetime.now(UTC)
        refresh = secrets.token_urlsafe(32)
        db.add(
            DeviceSession(
                id=uuid4(),
                account_id=account.id,
                refresh_digest=digest(refresh),
                expires_at=now + timedelta(days=30),
            )
        )
        access = jwt.encode(
            {
                "iss": request.app.state.issuer,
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
    response.headers["Cache-Control"] = "no-store"
    return Tokens(access_token=access, refresh_token=refresh)
