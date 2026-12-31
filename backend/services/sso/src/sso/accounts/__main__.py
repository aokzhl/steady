"""`python -m sso.accounts EMAIL`: an account made by the team, or the id of an existing one."""

import argparse
import getpass
import sys
from uuid import UUID

from sso.accounts.service import (
    EmailTaken,
    find_account_id,
    hash_password,
    normalized_email,
    provision_account,
)
from sso.core.database import open_database
from sso.core.settings import database_url


def existing_account(email: str) -> UUID | None:
    engine = open_database(database_url())
    try:
        return find_account_id(engine, email)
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
        print(provision_account(engine, email, password_hash))
    except EmailTaken:
        parser.exit(1, "The email already has an account\n")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
