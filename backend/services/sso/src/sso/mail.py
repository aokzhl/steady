import json
import logging
import os
import smtplib
import time
from collections.abc import Mapping
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from email.message import EmailMessage
from http.client import HTTPException as HttpProtocolError
from typing import Protocol
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

log = logging.getLogger("sso.mail")

RESEND_URL = "https://api.resend.com/emails"


@dataclass(frozen=True)
class Letter:
    # Names the letter, so that a repeated request does not send a second one.
    id: UUID
    to: str
    subject: str
    text: str
    html: str


class MailFailure(Exception):
    """The letter was not accepted. The message names no address and no code."""


class MailTransport(Protocol):
    def send(self, letter: Letter) -> None: ...


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ResendTransport:
    """https://resend.com/docs/api-reference/emails/send-email"""

    def __init__(
        self,
        api_key: str,
        sender: str,
        *,
        url: str = RESEND_URL,
        # Three requests fit into the time registration waits for a letter.
        timeout: float = 2.5,
        pauses: tuple[float, ...] = (0.2, 0.3),
    ):
        self._api_key = api_key
        self._sender = sender
        self._url = url
        self._timeout = timeout
        self._pauses = pauses
        self._opener = build_opener(NoRedirects)

    def send(self, letter: Letter) -> None:
        for pause in self._pauses:
            if self._accepted(letter):
                return
            time.sleep(pause)
        if not self._accepted(letter):
            raise MailFailure("Resend did not answer")

    def _accepted(self, letter: Letter) -> bool:
        """False asks to repeat the same request, which the key makes safe."""
        request = Request(
            self._url,
            method="POST",
            data=json.dumps(
                {
                    "from": self._sender,
                    "to": [letter.to],
                    "subject": letter.subject,
                    "text": letter.text,
                    "html": letter.html,
                }
            ).encode(),
            headers={
                "Authorization": f"Bearer {self._api_key}",
                "Content-Type": "application/json",
                "Idempotency-Key": str(letter.id),
                # Resend refuses requests without a User-Agent of the application.
                "User-Agent": "steady-sso/0.1",
            },
        )
        try:
            with self._opener.open(request, timeout=self._timeout):
                return True
        except HTTPError as error:
            with error:
                status, reason = error.code, resend_reason(error)
            # The first request may still be in progress after its timeout.
            passing = {
                "concurrent_idempotent_requests",
                "rate_limit_exceeded",
            }
            if status >= 500 or reason in passing:
                return False
            raise MailFailure(f"Resend refused: {status} {reason}") from None
        except (OSError, HttpProtocolError):
            return False


def resend_reason(error: HTTPError) -> str:
    # Only the name of the error: its message may quote the address.
    try:
        name = json.loads(error.read(10_000))["name"]
    except (ValueError, KeyError, TypeError, OSError, HttpProtocolError):
        return "unknown"
    return name if isinstance(name, str) and name.isidentifier() else "unknown"


class SmtpTransport:
    """SMTP without sign-in, for Mailpit in development and on the stand."""

    def __init__(self, host: str, port: int, sender: str, *, timeout: float = 5):
        self._host = host
        self._port = port
        self._sender = sender
        self._timeout = timeout

    def send(self, letter: Letter) -> None:
        message = EmailMessage()
        message["From"] = self._sender
        message["To"] = letter.to
        message["Subject"] = letter.subject
        message.set_content(letter.text)
        message.add_alternative(letter.html, subtype="html")
        try:
            with smtplib.SMTP(self._host, self._port, timeout=self._timeout) as smtp:
                smtp.send_message(message)
        except (OSError, smtplib.SMTPException) as error:
            raise MailFailure(f"SMTP failed: {type(error).__name__}") from None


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


def configured_transport(environ: Mapping[str, str] = os.environ):
    """
    The transport SSO_MAIL_TRANSPORT names, or None when mail is off. Incomplete settings turn
    mail off instead of stopping the service: sign-in does not depend on mail.
    """
    name = environ.get("SSO_MAIL_TRANSPORT")
    if not name:
        return None
    required = {
        "resend": ("SSO_RESEND_API_KEY", "SSO_MAIL_FROM"),
        "smtp": ("SSO_SMTP_URL", "SSO_MAIL_FROM"),
    }.get(name)
    if required is None:
        log.error("Mail is off: SSO_MAIL_TRANSPORT must be resend or smtp")
        return None
    values = [environ.get(variable, "").strip() for variable in required]
    missing = [name for name, value in zip(required, values, strict=True) if not value]
    if missing:
        log.error("Mail is off: set %s", " and ".join(missing))
        return None
    address, sender = values
    if name == "resend":
        return ResendTransport(address, sender)
    try:
        url = urlsplit(address)
        host, port = url.hostname, url.port
    except ValueError:
        host, port = None, None
    if not host or url.scheme != "smtp":
        log.error("Mail is off: SSO_SMTP_URL must look like smtp://host:port")
        return None
    return SmtpTransport(host, port or 25, sender)
