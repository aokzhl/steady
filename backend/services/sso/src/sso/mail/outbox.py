import logging
from concurrent.futures import Future, ThreadPoolExecutor

from sso.mail.transports import Letter, MailFailure, MailTransport

log = logging.getLogger("sso.mail")


class Outbox:
    """Sends letters on its own few threads: a slow mail service must not hold up sign-in."""

    def __init__(self, transport: MailTransport):
        self._transport = transport
        self._pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="mail")

    def send(self, letter: Letter) -> Future[bool]:
        """Resolves to whether the letter was accepted; a failure is logged."""
        return self._pool.submit(self._deliver, letter)

    def _deliver(self, letter: Letter) -> bool:
        try:
            self._transport.send(letter)
        except MailFailure as error:
            log.error("Letter %s was not sent. %s", letter.id, error)
            return False
        except Exception as error:
            # A traceback could quote the letter.
            log.error("Letter %s was not sent. %s", letter.id, type(error).__name__)
            return False
        return True

    def close(self) -> None:
        self._pool.shutdown(wait=True)
