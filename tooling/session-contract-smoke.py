"""Exercise both session contracts against the isolated HTTPS services and PostgreSQL."""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from http.cookiejar import CookieJar
from threading import Barrier
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener

sso = os.environ["STEADY_SSO_ORIGIN"]
focus = os.environ["STEADY_FOCUS_ORIGIN"]
web_origin = {"Origin": os.environ["SSO_WEB_ORIGIN"]}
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


def run():
    native = build_opener()
    jar = CookieJar()
    web = build_opener(HTTPCookieProcessor(jar))
    body, headers = call(native, "POST", sso + "/sessions", body=login)
    assert "set-cookie" not in headers
    app_tokens = json.loads(body)
    body, headers = call(
        web, "POST", sso + "/web/sessions", body=login, headers=web_origin, status=204
    )
    assert body == b"" and len(headers.get_all("Set-Cookie")) == 2
    cookies = {cookie.name: cookie for cookie in jar}
    for cookie in cookies.values():
        assert (
            cookie.secure
            and cookie.has_nonstandard_attr("HttpOnly")
            and not cookie.domain_specified
        )
        assert cookie.get_nonstandard_attr("SameSite").lower() == "strict"
    cookie_name = "__Secure-steady_refresh"
    first_web = cookies[cookie_name].value
    assert cookies[cookie_name].path == "/web/sessions"
    assert cookies["__Host-steady_access"].path == "/"
    assert json.loads(call(web, "GET", focus + "/account")[0])["id"] == expected_id
    access = {"Authorization": "Bearer " + app_tokens["access_token"]}
    assert (
        json.loads(call(native, "GET", focus + "/account", headers=access)[0])["id"]
        == expected_id
    )

    # A browser session cannot be exchanged for a JSON token pair.
    call(web, "POST", sso + "/sessions/refresh", status=422)
    call(
        native,
        "POST",
        sso + "/sessions/refresh",
        body={"refresh_token": first_web},
        status=401,
    )
    call(
        web,
        "POST",
        sso + "/web/sessions/refresh",
        headers={"Origin": "https://other.test"},
        status=403,
    )
    body, headers = call(
        web, "POST", sso + "/web/sessions/refresh", headers=web_origin, status=204
    )
    assert body == b"" and len(headers.get_all("Set-Cookie")) == 2
    assert (
        next(cookie.value for cookie in jar if cookie.name == cookie_name) != first_web
    )
    assert json.loads(call(web, "GET", focus + "/account")[0])["id"] == expected_id
    call(
        native,
        "POST",
        sso + "/web/sessions/refresh",
        headers={**web_origin, "Cookie": f"{cookie_name}={first_web}"},
        status=401,
    )
    call(web, "POST", sso + "/web/sessions/refresh", headers=web_origin, status=401)

    # Reuse of the web token closed only the browser session.
    body, headers = call(
        native,
        "POST",
        sso + "/sessions/refresh",
        body={"refresh_token": app_tokens["refresh_token"]},
    )
    assert "set-cookie" not in headers
    rotated = json.loads(body)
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
    print("Web cookie and native Bearer session contracts passed over HTTPS.")


if __name__ == "__main__":
    run()
