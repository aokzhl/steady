from typing import Annotated

from fastapi import Depends, Request

from assistant.consent.service import ConsentText


def shown_text(request: Request) -> ConsentText:
    return request.app.state.consent


ShownText = Annotated[ConsentText, Depends(shown_text)]
