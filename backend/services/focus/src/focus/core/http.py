from urllib.request import HTTPRedirectHandler

from pydantic import BaseModel


class ErrorDetail(BaseModel):
    detail: str


class NoRedirect(HTTPRedirectHandler):
    """For requests to the other services: a redirect is an error, not another address to ask."""

    def redirect_request(self, *args, **kwargs):
        return None
