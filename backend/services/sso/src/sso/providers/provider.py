"""What sign-in asks of Google, and will ask of Apple."""

from dataclasses import dataclass, field
from typing import Literal, Protocol

ProviderName = Literal["google"]

# As letters name them to the person.
TITLES: dict[ProviderName, str] = {"google": "Google"}


class ProviderFailure(Exception):
    """The provider did not say who the person is. The message quotes none of its secrets."""


@dataclass(frozen=True)
class BrowserRequest:
    """What ties the answer of the provider to one sign-in. New for each."""

    state: str = field(repr=False)
    nonce: str = field(repr=False)
    # The secret of sso itself for the provider (RFC 9700, 2.1.1), not the one of the app.
    verifier: str = field(repr=False)


@dataclass(frozen=True)
class Person:
    # The id that the provider never changes.
    subject: str
    # None when the provider gives no address a letter can go to.
    email: str | None
    # The provider knows that the address belongs to the person now.
    vouches_for_email: bool


class Provider(Protocol):
    @property
    def name(self) -> ProviderName: ...

    def address(self, request: BrowserRequest) -> str:
        """Where the browser of the person goes."""
        ...

    def person(self, code: str, nonce: str, verifier: str) -> Person:
        """Exchanges the code the browser has brought, or raises `ProviderFailure`."""
        ...
