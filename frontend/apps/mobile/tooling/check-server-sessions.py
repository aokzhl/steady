"""Observe only session IDs in the disposable sso database while the A/B flow runs."""

import os
import subprocess
import sys
import time
from uuid import UUID

from sqlalchemy import select
from sso.database import database_url, open_database
from sso.models import DeviceSession


def main() -> int:
    alice = UUID(os.environ["STEADY_TEST_ACCOUNT_ID"])
    bob = UUID(os.environ["STEADY_TEST_ACCOUNT_ID_B"])
    engine = open_database(database_url())
    query = select(DeviceSession.id, DeviceSession.account_id).where(
        DeviceSession.transport == "native", DeviceSession.account_id.in_([alice, bob])
    )

    def sessions():
        with engine.connect() as database:
            return dict(database.execute(query).tuples().all())

    original = sessions()
    issued = {alice: [], bob: []}

    def observe():
        for session, owner in sessions().items():
            if session not in original and session not in issued[owner]:
                issued[owner].append(session)

    with subprocess.Popen(sys.argv[1:]) as flow:
        while flow.poll() is None:
            observe()
            time.sleep(0.2)
        if flow.returncode:
            return flow.returncode
        observe()

    if len(issued[alice]) != 2 or len(issued[bob]) != 1:
        raise RuntimeError(
            "Expected the simulator to open sessions for A, B and A again"
        )
    expected = {**original, issued[alice][-1]: alice}
    deadline = time.monotonic() + 10
    while sessions() != expected:
        if time.monotonic() >= deadline:
            raise RuntimeError(
                "sso did not revoke the two signed-out device sessions or retain the other sessions"
            )
        time.sleep(0.2)
    print(
        "sso revoked the first A and B sessions and retained the final A and all pre-existing sessions."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
