import os
from asyncio import to_thread
from collections.abc import AsyncGenerator
from threading import Thread

from focus.assistant_texts.client import assistant_from
from focus.assistant_texts.sender import TextSender
from focus.core.database import EngineDependency


async def text_sending(engine: EngineDependency) -> AsyncGenerator[None]:
    """Goes on by itself while Focus runs; nothing is sent when the Assistant is not there."""
    assistant = assistant_from(os.environ)
    if assistant is None:
        yield
        return
    sender = TextSender(engine, assistant)
    sending = Thread(target=sender.run, daemon=True)
    sending.start()
    try:
        yield
    finally:
        sender.stopping.set()
        await to_thread(sending.join, 3)
