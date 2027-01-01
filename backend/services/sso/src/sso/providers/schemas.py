import re
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field, SecretStr

from sso.providers.apps import AppName
from sso.providers.provider import ProviderName
from sso.sessions.schemas import Tokens

# Why a sign-in or a change of the ways to sign in has ended without a result.
Refusal = Literal[
    "cancelled",
    "provider_failed",
    "email_unusable",
    "linked_to_other_account",
    "account_has_other_link",
    "last_sign_in_method",
]


class RefusalDetail(BaseModel):
    detail: Refusal


class InvalidSignInDetail(BaseModel):
    detail: Literal["invalid_sign_in"]


class WrongCodeDetail(BaseModel):
    detail: Literal["invalid_sign_in", "wrong_code"]


class ProviderUnavailableDetail(BaseModel):
    detail: Literal["provider_unavailable"]


class MailUnavailableDetail(BaseModel):
    detail: Literal["mail_unavailable"]


class TooManyCodesDetail(BaseModel):
    detail: Literal["too_many_codes"]


class TooManyAttemptsDetail(BaseModel):
    detail: Literal["too_many_attempts"]


VERIFIER = re.compile(r"[A-Za-z0-9._~-]+")

Secret = Annotated[SecretStr, Field(min_length=1, max_length=256)]
CodeChallenge = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{43}$")]


def unreserved(value: SecretStr) -> SecretStr:
    if not VERIFIER.fullmatch(value.get_secret_value()):
        raise ValueError("Expected a code_verifier of RFC 7636")
    return value


CodeVerifier = Annotated[
    SecretStr, Field(min_length=43, max_length=128), AfterValidator(unreserved)
]


class AppRequest(BaseModel):
    app: AppName
    code_challenge: CodeChallenge = Field(
        description="BASE64URL(SHA256(code_verifier)) of RFC 7636, a new one for each request."
    )


class LinkRequest(AppRequest):
    refresh_token: Secret


class StartedSignIn(BaseModel):
    authorization_url: str = Field(description="Open it in the browser of the system.")
    expires_in: int


class ReturnedCode(BaseModel):
    code: Secret
    code_verifier: CodeVerifier


class PendingSignIn(BaseModel):
    pending: Secret


class EmailCode(PendingSignIn):
    code: SecretStr = Field(min_length=6, max_length=6)


class PendingLink(PendingSignIn):
    refresh_token: Secret


class CurrentSession(BaseModel):
    refresh_token: Secret


class SignedIn(BaseModel):
    outcome: Literal["signed_in"] = "signed_in"
    tokens: Tokens
    linked: bool = Field(
        default=False,
        description="This very sign-in has linked the provider to an account there was. The app tells the person.",
    )


class Linked(BaseModel):
    outcome: Literal["linked"] = "linked"


class Unfinished(BaseModel):
    pending: str = Field(description="The secret that continues this sign-in.")
    email: str
    expires_in: int


class AccountMissing(Unfinished):
    outcome: Literal["account_missing"] = "account_missing"


class EmailCodeRequired(Unfinished):
    outcome: Literal["email_code_required"] = "email_code_required"


SignInOutcome = Annotated[
    SignedIn | Linked | AccountMissing | EmailCodeRequired,
    Field(discriminator="outcome"),
]


class PasswordMethod(BaseModel):
    kind: Literal["password"] = "password"


class ProviderMethod(BaseModel):
    kind: ProviderName
    email: str | None = Field(
        description="As the provider named it at the last sign-in. May differ from the email of the account."
    )


class SignInMethods(BaseModel):
    email: str
    methods: list[PasswordMethod | ProviderMethod]
