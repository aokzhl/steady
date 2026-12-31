"""Who may use the Assistant in the beta: PYTHONPATH=src python -m assistant.beta {add|remove} ACCOUNT | list

The account is its id in sso, which `python -m sso.accounts --id EMAIL` prints. A change counts from the next
request on, whatever token the account has.
"""

import argparse
from uuid import UUID

from sqlalchemy import create_engine, delete, select
from sqlalchemy.dialects.postgresql import insert

from assistant.consent.tables import beta_accounts
from assistant.core.settings import database_url


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="python -m assistant.beta", description="The accounts of the beta"
    )
    actions = parser.add_subparsers(dest="action", required=True)
    for name, does in (("add", "Let an account in"), ("remove", "Take one out")):
        action = actions.add_parser(name, help=does)
        action.add_argument("account", type=UUID, help="Its id in sso")
    actions.add_parser("list", help="Print the ids")
    given = parser.parse_args()
    engine = create_engine(database_url())
    try:
        with engine.begin() as db:
            if given.action == "list":
                added = select(beta_accounts).order_by(beta_accounts.c.added_at)
                for account in db.execute(added):
                    print(f"{account.owner_id}  {account.added_at:%Y-%m-%d}")
            elif given.action == "add":
                db.execute(
                    insert(beta_accounts)
                    .values(owner_id=given.account)
                    .on_conflict_do_nothing()
                )
            elif not db.execute(
                delete(beta_accounts).where(beta_accounts.c.owner_id == given.account)
            ).rowcount:
                parser.exit(1, "The account is not in the beta\n")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
