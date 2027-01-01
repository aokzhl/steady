"""What the steps of a sign-in come to, and how they refuse."""

from dataclasses import dataclass

from fastapi import HTTPException

from sso.core.http import NO_STORE
from sso.mail.transports import Letter
from sso.providers.schemas import Refusal, SignInOutcome


@dataclass(frozen=True)
class Result:
    """What a step has come to. It is raised or returned only after the commit."""

    outcome: SignInOutcome | Refusal
    letter: Letter | None = None


def refused(status: int, name: str) -> HTTPException:
    return HTTPException(status, name, headers=NO_STORE)


def invalid_sign_in() -> HTTPException:
    return refused(400, "invalid_sign_in")
