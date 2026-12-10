import json
from io import BytesIO
from time import time
from uuid import uuid4

import jwt
from jwt.algorithms import RSAAlgorithm

ISSUER = "https://steady.test/sso"


def public_key(key, kid):
    return dict(json.loads(RSAAlgorithm.to_jwk(key.public_key())), kid=kid, alg="RS256")


def headers(key, kid="first", **claims):
    payload = {
        "sub": str(uuid4()),
        "email": "account@example.test",
        "iss": ISSUER,
        "aud": "steady-focus",
        "exp": int(time()) + 600,
        "iat": int(time()),
        **claims,
    }
    access = jwt.encode(
        payload, key, algorithm="RS256", headers={"kid": kid, "typ": "at+jwt"}
    )
    return {"Authorization": f"Bearer {access}"}


class KeyEndpoint:
    def __init__(self, keys):
        self.keys = keys
        self.requests = 0
        self.available = True

    def open(self, request, timeout):
        assert request.full_url == ISSUER + "/.well-known/jwks.json"
        self.requests += 1
        if not self.available:
            raise OSError("sso offline")
        return BytesIO(json.dumps({"keys": self.keys}).encode())
