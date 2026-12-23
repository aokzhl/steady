import argparse
import getpass
import sys
import uuid

from pwdlib import PasswordHash
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from sso.database import database_url, open_database
from sso.models import Account, Registration

passwords = PasswordHash.recommended()
_dummy_hash = passwords.hash("unused")


class EmailNotConfirmed(Exception):
    """The password is right, but its registration still waits for the code."""


def normalized_email(value: str) -> str:
    return value.strip().casefold()


def authenticate(engine: Engine, email: str, password: str) -> Account | None:
    address = normalized_email(email)
    with Session(engine) as db:
        account = db.scalar(select(Account).where(Account.email == address))
        registration = db.get(Registration, address)
    valid = passwords.verify(
        password, account.password_hash if account else _dummy_hash
    )
    if account and valid and account.confirmed:
        return account
    # Both hashes are checked for every refusal: its time must not tell which of them exist.
    waiting = passwords.verify(
        password, registration.password_hash if registration else _dummy_hash
    )
    if waiting or (account and valid):
        raise EmailNotConfirmed
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision a confirmed Steady account")
    parser.add_argument("email")
    parser.add_argument(
        "--password-stdin", action="store_true", help="Read one password from a pipe"
    )
    args = parser.parse_args()
    email = normalized_email(args.email)
    if "@" not in email or len(email) > 320:
        parser.error("Expected an email address")
    password = (
        sys.stdin.readline().rstrip("\r\n")
        if args.password_stdin
        else getpass.getpass("Password: ")
    )
    if not 1 <= len(password) <= 1024:
        parser.error("Expected a password of 1–1024 characters")
    engine = open_database(database_url())
    try:
        account_id = uuid.uuid4()
        with Session(engine) as db, db.begin():
            db.add(
                Account(
                    id=account_id,
                    email=email,
                    password_hash=passwords.hash(password),
                    confirmed=True,
                )
            )
        print(account_id)
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
