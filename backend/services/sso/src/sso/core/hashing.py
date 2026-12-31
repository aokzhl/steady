from collections.abc import Callable
from functools import partial
from typing import Annotated

from anyio import CapacityLimiter, Semaphore, fail_after, to_thread
from fastapi import Depends, HTTPException

# Argon2 takes 64 MB, and the container has 512.
REQUESTS_AT_ONCE = 2
LONGEST_WAIT = 2


class HashingRequests:
    """
    Runs the requests that hash a password, a few at a time and on threads of their own. The rest
    wait without a thread or a database connection, so a flood of sign-ins does not hold up
    renewals, keys and the health check. The wait does not depend on the email.
    """

    def __init__(self):
        self._slots = Semaphore(REQUESTS_AT_ONCE)
        self._threads = CapacityLimiter(REQUESTS_AT_ONCE)

    async def run[**P, T](
        self, work: Callable[P, T], *args: P.args, **kwargs: P.kwargs
    ) -> T:
        try:
            with fail_after(LONGEST_WAIT):
                await self._slots.acquire()
        except TimeoutError:
            raise HTTPException(
                503, "Too busy", headers={"Cache-Control": "no-store"}
            ) from None
        try:
            return await to_thread.run_sync(
                partial(work, *args, **kwargs), limiter=self._threads
            )
        finally:
            self._slots.release()


async def hashing_requests() -> HashingRequests:
    # `async`, so that the limits are made on the event loop that waits for them.
    return HashingRequests()


HashingDependency = Annotated[
    HashingRequests, Depends(hashing_requests, scope="lifespan")
]
