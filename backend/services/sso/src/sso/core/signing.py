"""The key that signs the tokens of sso, and the public keys other services check them with."""

import hashlib
import hmac
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPrivateKey
from fastapi import Depends, HTTPException
from jwt.algorithms import RSAAlgorithm
from pydantic import BaseModel, Field

from sso.core import settings


class PublicSigningKey(BaseModel):
    kty: Literal["RSA"] = "RSA"
    kid: str = Field(min_length=1)
    alg: Literal["RS256"] = "RS256"
    use: Literal["sig"] = "sig"
    n: str
    e: str


class SigningKeys(BaseModel):
    keys: list[PublicSigningKey]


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


def configured_signing_key(issuer: str | None) -> SigningKey | None:
    key_file = settings.signing_key_file()
    key_pem = settings.signing_key_pem()
    if key_file and key_pem:
        raise ValueError("Set SSO_SIGNING_KEY_FILE or SSO_SIGNING_KEY, not both")
    if (key_file or key_pem) and urlsplit(issuer or "").scheme != "https":
        raise ValueError("SSO_ISSUER must be an HTTPS origin")
    if key_file:
        return SigningKey(key_file)
    if key_pem:
        return SigningKey.from_pem(key_pem.encode("ascii"))
    return None


@dataclass(frozen=True)
class Signer:
    key: SigningKey
    # Every token names it.
    issuer: str


def configured_signer() -> Signer | None:
    """Without a key sso starts, but issues no tokens. Wrong settings stop the start."""
    issuer = settings.issuer()
    key = configured_signing_key(issuer)
    return Signer(key, issuer) if key and issuer else None


SignerDependency = Annotated[
    Signer | None, Depends(configured_signer, scope="lifespan")
]


def required_signer(signer: Signer | None) -> Signer:
    """
    Not a dependency: those run before the input is checked, and a wrong request is refused as such
    without a key too.
    """
    if signer is None:
        raise HTTPException(503, "Signing key unavailable")
    return signer


def published_keys(current: SigningKey) -> SigningKeys:
    keys = [current.jwk]
    extra = settings.additional_keys_file()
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
