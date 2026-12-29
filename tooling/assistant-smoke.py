"""One reply of the Assistant on the stand: real sso tokens, HTTPS and the scripted model."""

import json
import os
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

sso = os.environ["STEADY_SSO_ORIGIN"]
focus = os.environ["STEADY_FOCUS_ORIGIN"]
assistant = os.environ["STEADY_ASSISTANT_ORIGIN"]


def call(method, url, *, token=None, body=None, status=200):
    request = Request(url, method=method)
    if token:
        request.add_header("Authorization", "Bearer " + token)
    if body is not None:
        request.add_header("Content-Type", "application/json")
        request.data = json.dumps(body).encode()
    try:
        response = urlopen(request, timeout=20)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == status, (method, url, response.status, status)
        return response.read().decode()


def tokens(suffix=""):
    """The tokens of one account: for Focus, for PowerSync and for the Assistant."""
    login = {
        "email": os.environ["STEADY_TEST_EMAIL" + suffix],
        "password": os.environ["STEADY_TEST_PASSWORD" + suffix],
    }
    access = json.loads(call("POST", sso + "/sessions", body=login))["access_token"]
    return (
        access,
        *(
            json.loads(call("POST", sso + path, token=access))["token"]
            for path in ("/sync-tokens", "/assistant-tokens")
        ),
    )


focus_token, sync, token_a = tokens()
token_b = tokens("_B")[-1]
chat = f"{assistant}/chats/{uuid4()}"

for foreign in (focus_token, sync):
    call("GET", chat, token=foreign, status=401)
call("GET", focus + "/account", token=token_a, status=401)

access = json.loads(call("GET", assistant + "/access", token=token_a))
assert access["in_beta"], access
asked = {"id": str(uuid4()), "message": {"id": "m1", "text": "Проверка стенда"}}
call("POST", chat + "/replies", token=token_a, body=asked, status=403)
agreed = {"version": access["consent"]["version"]}
call("PUT", assistant + "/consent", token=token_a, body=agreed)
stream = call("POST", chat + "/replies", token=token_a, body=asked)
assert stream.rstrip().split("\n\n")[-1].startswith("data: [DONE]"), stream
events = f"{chat}/replies/{asked['id']}/events"
assert call("GET", events, token=token_a) == stream

shown = json.loads(call("GET", chat, token=token_a))
assert shown["last_reply"]["status"] == "completed", shown
assert "Проверка стенда" in shown["messages"][-1]["parts"][-1]["text"], shown
for hidden in (chat, events):
    call("GET", hidden, token=token_b, status=404)
assert json.loads(call("GET", assistant + "/chats", token=token_b)) == {"chats": []}
call("DELETE", assistant + "/consent?delete_chats=true", token=token_a, status=204)
call("GET", chat, token=token_a, status=404)
print("The Assistant answered on the stand after a consent, for its own token and account only.")
