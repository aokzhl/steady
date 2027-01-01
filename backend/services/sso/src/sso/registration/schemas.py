import re
from typing import Annotated

from pydantic import AfterValidator, BaseModel, Field, SecretStr

from sso.accounts.service import normalized_email

ATOM = r"[a-z0-9!#$%&'*+/=?^_`{|}~-]+"
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
ADDRESS = re.compile(
    rf"(?=.{{1,64}}@){ATOM}(?:\.{ATOM})*@(?:{LABEL}\.)+(?=[a-z]){LABEL}"
)


def plain_address(value: str) -> str:
    """One ASCII address: nothing in it may start a second recipient or a header."""
    email = normalized_email(value)
    if len(email) > 254 or not ADDRESS.fullmatch(email):
        raise ValueError("Expected an email address")
    return email


EmailAddress = Annotated[str, Field(max_length=320), AfterValidator(plain_address)]
NewPassword = Annotated[SecretStr, Field(min_length=8, max_length=1024)]


class NewAccount(BaseModel):
    email: EmailAddress
    password: NewPassword


class CodeRequest(BaseModel):
    email: EmailAddress


class RedeemedCode(BaseModel):
    email: EmailAddress
    code: SecretStr = Field(min_length=6, max_length=6)
    password: NewPassword


class NewPasswordByCode(RedeemedCode):
    refresh_token: SecretStr | None = Field(
        default=None,
        min_length=1,
        max_length=256,
        description="Of the session that sets the password in the settings. That session stays open.",
    )
