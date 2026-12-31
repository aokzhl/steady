"""`python -m sso.accounts EMAIL`: an account made by the team, or the id of an existing one."""

import argparse
import getpass
import sys
import uuid

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from sso.accounts.email_codes import forget_codes, lock_email
from sso.accounts.service import hash_password, normalized_email
from sso.accounts.tables import Account, Registration
from sso.core.database import open_database
from sso.core.settings import database_url


def existing_account(email: str) -> uuid.UUID | None:
    engine = open_database(database_url())
    try:
        with Session(engine) as db:
            return db.scalar(select(Account.id).where(Account.email == email))
    finally:
        engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="python -m sso.accounts",
        description="Provision a confirmed Steady account",
    )
    parser.add_argument("email")
    parser.add_argument(
        "--password-stdin", action="store_true", help="Read one password from a pipe"
    )
    parser.add_argument(
        "--id",
        action="store_true",
        help="Print the id of an existing account and change nothing",
    )
    args = parser.parse_args()
    email = normalized_email(args.email)
    if "@" not in email or len(email) > 320:
        parser.error("Expected an email address")
    if args.id:
        account_id = existing_account(email)
        if account_id is None:
            parser.exit(1, "The email has no account\n")
        print(account_id)
        return
    password = (
        sys.stdin.readline().rstrip("\r\n")
        if args.password_stdin
        else getpass.getpass("Password: ")
    )
    if not 1 <= len(password) <= 1024:
        parser.error("Expected a password of 1–1024 characters")
    password_hash = hash_password(password)
    engine = open_database(database_url())
    try:
        account_id = uuid.uuid4()
        with Session(engine) as db, db.begin():
            # The owner may be confirming the same email right now.
            lock_email(db, email)
            if db.scalar(select(Account.id).where(Account.email == email)):
                parser.exit(1, "The email already has an account\n")
            db.execute(delete(Registration).where(Registration.email == email))
            forget_codes(db, email)
            db.add(
                Account(
                    id=account_id,
                    email=email,
                    password_hash=password_hash,
                    confirmed=True,
                )
            )
        print(account_id)
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
