from datetime import timedelta
from typing import Literal

from pydantic import BaseModel, Field, SecretStr

ACCESS_LIFETIME = timedelta(minutes=10)


class EmailNotConfirmedDetail(BaseModel):
    detail: Literal["email_not_confirmed"]


class SessionEndedDetail(BaseModel):
    detail: Literal["session_ended"]


class SignIn(BaseModel):
    email: str = Field(min_length=1, max_length=320)
    password: SecretStr = Field(min_length=1, max_length=1024)


class Tokens(BaseModel):
    access_token: str
    refresh_token: str
    token_type: Literal["Bearer"] = "Bearer"
    expires_in: int = int(ACCESS_LIFETIME.total_seconds())


class NativeRefresh(BaseModel):
    refresh_token: SecretStr = Field(min_length=1, max_length=256)


class ExchangedToken(BaseModel):
    token: str
    expires_in: int


class SyncToken(ExchangedToken):
    pass


class AssistantToken(ExchangedToken):
    pass
