import secrets
from typing import Annotated

from fastapi import Depends

from sso.core.signing import SignerDependency


def code_key(signer: SignerDependency) -> bytes:
    """Without a signing key, as in Compose, codes do not outlive the process."""
    if signer is None:
        return secrets.token_bytes(32)
    return signer.key.derived_secret(b"steady email codes")


CodeKeyDependency = Annotated[bytes, Depends(code_key, scope="lifespan")]
