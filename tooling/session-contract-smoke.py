"""Exercise the native session contract against the isolated HTTPS services and PostgreSQL."""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from urllib.error import HTTPError
from urllib.request import Request, build_opener

sso = os.environ["STEADY_SSO_ORIGIN"]
focus = os.environ["STEADY_FOCUS_ORIGIN"]
login = {
    "email": os.environ["STEADY_TEST_EMAIL"],
    "password": os.environ["STEADY_TEST_PASSWORD"],
}
expected_id = os.environ["STEADY_TEST_ACCOUNT_ID"]


def call(client, method, url, *, body=None, headers=None, status=200):
    request = Request(url, method=method, headers=dict(headers or {}))
    if body is not None:
        request.add_header("Content-Type", "application/json")
        request.data = json.dumps(body).encode()
    try:
        response = client.open(request, timeout=5)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == status, (method, url, response.status, status)
        return response.read(), response.headers


def native_refresh(client, token, *, status=200):
    body, _ = call(
        client,
        "POST",
        sso + "/sessions/refresh",
        body={"refresh_token": token},
        status=status,
    )
    return json.loads(body)


def native_logout(client, token):
    body, headers = call(
        client,
        "POST",
        sso + "/sessions/logout",
        body={"refresh_token": token},
        status=204,
    )
    assert body == b""
    assert headers["Cache-Control"] == "no-store"


def check_native_logout():
    client = build_opener()
    phone = json.loads(call(client, "POST", sso + "/sessions", body=login)[0])
    mac = json.loads(call(client, "POST", sso + "/sessions", body=login)[0])
    call(client, "POST", sso + "/sessions/logout", status=422)
    native_logout(client, phone["refresh_token"])
    native_logout(client, phone["refresh_token"])
    native_refresh(client, phone["refresh_token"], status=401)
    for session in (phone, mac):
        body, _ = call(
            client,
            "GET",
            focus + "/account",
            headers={"Authorization": "Bearer " + session["access_token"]},
        )
        assert json.loads(body)["id"] == expected_id
    native_refresh(client, mac["refresh_token"])


def check_deferred_logout():
    client = build_opener()
    phone = json.loads(call(client, "POST", sso + "/sessions", body=login)[0])

    saved = phone["refresh_token"]
    rotated = native_refresh(client, saved)
    latest = native_refresh(client, rotated["refresh_token"])
    new_login = json.loads(call(client, "POST", sso + "/sessions", body=login)[0])
    native_logout(client, saved)
    native_logout(client, saved)
    native_refresh(client, latest["refresh_token"], status=401)
    native_refresh(client, new_login["refresh_token"])


def run():
    check_native_logout()
    check_deferred_logout()
    native = build_opener()
    app_tokens = json.loads(call(native, "POST", sso + "/sessions", body=login)[0])
    access = {"Authorization": "Bearer " + app_tokens["access_token"]}
    assert (
        json.loads(call(native, "GET", focus + "/account", headers=access)[0])["id"]
        == expected_id
    )
    rotated = native_refresh(native, app_tokens["refresh_token"])
    assert rotated["refresh_token"] != app_tokens["refresh_token"]
    # Two simultaneous exchanges of the same native token: one success, then session revocation.
    barrier = Barrier(2)

    def exchange():
        barrier.wait(timeout=5)
        request = Request(
            sso + "/sessions/refresh",
            data=json.dumps({"refresh_token": rotated["refresh_token"]}).encode(),
            headers={"Content-Type": "application/json"},
        )
        try:
            with build_opener().open(request, timeout=5) as response:
                return response.status, json.load(response)["refresh_token"]
        except HTTPError as error:
            with error:
                return error.code, None

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: exchange(), range(2)))
    assert sorted(status for status, _ in results) == [200, 401]
    replacement = next(token for status, token in results if status == 200)
    call(
        native,
        "POST",
        sso + "/sessions/refresh",
        body={"refresh_token": replacement},
        status=401,
    )
    print("Native Bearer session contracts passed over HTTPS.")


if __name__ == "__main__":
    run()
