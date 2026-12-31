import os
from typing import Annotated

from fastapi import Depends

from assistant.consent.providers import providers_from
from assistant.consent.service import ConsentText


def shown_text() -> ConsentText:
    return providers_from(os.environ).consent


ShownText = Annotated[ConsentText, Depends(shown_text, scope="lifespan")]
