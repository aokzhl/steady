"""What the browser shows when the person comes back from the provider."""

from html import escape

from fastapi.responses import HTMLResponse

from sso.core.http import NO_STORE

HEADERS = {
    **NO_STORE,
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    # The address of this page has the code and the state of the provider.
    "Referrer-Policy": "no-referrer",
}

STYLE = """
:root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif; }
body { max-width: 26rem; margin: 20vh auto; padding: 0 1rem; text-align: center; }
h1 { font-size: 1.25rem; }
"""


def _page(status: int, title: str, body: str, head: str = "") -> HTMLResponse:
    return HTMLResponse(
        f'<!doctype html><html lang="ru"><head><meta charset="utf-8">'
        f'<meta name="viewport" content="width=device-width">{head}'
        f"<title>{title}</title><style>{STYLE}</style></head>"
        f"<body><h1>{title}</h1>{body}</body></html>",
        status_code=status,
        headers=HEADERS,
    )


def back_to_app_page(address: str) -> HTMLResponse:
    """A redirect to an app would leave the tab of a Mac on the page of the provider."""
    address = escape(address)
    return _page(
        200,
        "Вернитесь в Steady",
        f'<p>Если Steady не открылся сам, <a href="{address}">откройте его</a>. '
        "Эту вкладку можно закрыть.</p>",
        head=f'<meta http-equiv="refresh" content="0;url={address}">',
    )


def unknown_sign_in_page() -> HTMLResponse:
    return _page(
        400,
        "Этот вход уже не действует",
        "<p>Вернитесь в Steady и начните вход снова. Эту вкладку можно закрыть.</p>",
    )
