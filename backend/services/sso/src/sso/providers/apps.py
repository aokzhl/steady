"""The apps a browser may return to after the provider."""

from typing import Literal
from urllib.parse import urlencode

AppName = Literal["mac", "iphone", "android"]

# The ids of the apps, as RFC 8252, 7.1 asks. An app names itself, and never an address: otherwise
# the code could be sent to anybody.
RETURN_ADDRESSES: dict[AppName, str] = {
    "mac": "app.steady.desktop:/sign-in",
    "iphone": "app.steady.mobile:/sign-in",
    "android": "app.steady.mobile:/sign-in",
}


def return_address(app: AppName, code: str) -> str:
    return f"{RETURN_ADDRESSES[app]}?{urlencode({'code': code})}"
