"""A service for a process of its own, which the test kills in the middle of a reply."""

import json
import os
from datetime import timedelta
from unittest.mock import patch

from script import Gate, Script
from tokens import KeyEndpoint

from assistant import auth, replies, turns
from assistant.app import create_app


def create():
    endpoint = KeyEndpoint(json.loads(os.environ["TEST_KEYS"]))
    patch.object(auth, "build_opener", lambda *_: endpoint).start()
    for module in (replies, turns):
        patch.object(module, "LEASE", timedelta(seconds=1)).start()
    return create_app(model=Script(["Первое. ", Gate()]).model)
