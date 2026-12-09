import argparse
import getpass
import uuid
from dataclasses import dataclass

from pwdlib import PasswordHash
from sqlalchemy import Engine, text

from sso.database import database_url, open_database

_passwords = PasswordHash.recommended()
_dummy_hash = _passwords.hash("unused")


@dataclass(frozen=True)
class Account:
    id: uuid.UUID
    email: str


def authenticate(engine: Engine, email: str, password: str) -> Account | None:
    with engine.connect() as conn:
        account = conn.execute(
            text(
                "SELECT id, email, password_hash, confirmed FROM accounts WHERE email = :email"
            ),
            {"email": email.strip().casefold()},
        ).one_or_none()
    valid = _passwords.verify(
        password, account.password_hash if account else _dummy_hash
    )
    return (
        Account(account.id, account.email)
        if account and valid and account.confirmed
        else None
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision a confirmed Steady account")
    parser.add_argument("email")
    email = parser.parse_args().email.strip().casefold()
    if "@" not in email or len(email) > 320:
        parser.error("Expected an email address")
    password = getpass.getpass("Password: ")
    if not 1 <= len(password) <= 1024:
        parser.error("Expected a password of 1–1024 characters")
    engine = open_database(database_url())
    try:
        account_id = uuid.uuid4()
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO accounts (id, email, password_hash, confirmed) "
                    "VALUES (:id, :email, :password_hash, true)"
                ),
                {
                    "id": account_id,
                    "email": email,
                    "password_hash": _passwords.hash(password),
                },
            )
        print(account_id)
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
