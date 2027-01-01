from typing import Annotated

from anyio import CapacityLimiter
from fastapi import Depends

from sso.core.signing import SignerDependency
from sso.mail.dependencies import shared_outbox
from sso.mail.outbox import Outbox
from sso.providers.google import configured_google
from sso.providers.provider import Provider, ProviderName

Providers = dict[ProviderName, Provider]

# Each takes a thread for as long as the provider is silent.
PROVIDER_REQUESTS_AT_ONCE = 8


def configured_providers(signer: SignerDependency) -> Providers:
    """Those that are set up. Without a key sso could not finish a sign-in, so there are none."""
    google = configured_google(signer.issuer) if signer else None
    return {"google": google} if google else {}


async def provider_requests() -> CapacityLimiter:
    # `async`, so that the limit is made on the event loop that waits for it.
    return CapacityLimiter(PROVIDER_REQUESTS_AT_ONCE)


ProvidersDependency = Annotated[
    Providers, Depends(configured_providers, scope="lifespan")
]
ProviderRequestsDependency = Annotated[
    CapacityLimiter, Depends(provider_requests, scope="lifespan")
]
# Unlike `OutboxDependency` it lets a request go on without mail: a letter about what has been done
# must not undo it. Only the code from a letter cannot do without.
OptionalOutboxDependency = Annotated[
    Outbox | None, Depends(shared_outbox, scope="lifespan")
]
