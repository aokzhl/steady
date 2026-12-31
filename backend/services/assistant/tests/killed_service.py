"""A service for a process of its own, which the test kills in the middle of a reply."""

import json
import os
from datetime import timedelta
from unittest.mock import patch

from script import Gate, Script
from service import app_with
from tokens import KeyEndpoint

from assistant.chats import replies
from assistant.core import auth


def create():
    endpoint = KeyEndpoint(json.loads(os.environ["TEST_KEYS"]))
    patch.object(auth, "build_opener", lambda *_: endpoint).start()
    patch.object(replies, "LEASE", timedelta(seconds=1)).start()
    model = Script(["Первое. ", Gate()]).model
    return app_with(os.environ["ASSISTANT_DATABASE_URL"], model=model)
