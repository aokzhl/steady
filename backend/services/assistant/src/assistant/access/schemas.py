from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


class ShownConsent(BaseModel):
    """The text to agree to. A client shows it as it is, under headings of its own."""

    version: str
    recipients: list[str]
    purpose: str
    sent: str
    recipients_note: str
    changes: str
    summary: Annotated[str, Field(description="All of it in a line, for the settings")]


class Access(BaseModel):
    in_beta: bool
    consent_given: Annotated[
        bool,
        Field(description="Whether the account has agreed to exactly this text"),
    ]
    consent: ShownConsent


class GivenConsent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: Annotated[
        str, Field(max_length=64, description="The version the person was shown")
    ]


class NotInBeta(BaseModel):
    detail: Literal["not_in_beta"]


class ConsentChanged(BaseModel):
    detail: Literal["consent_changed"]
