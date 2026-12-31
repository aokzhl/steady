from collections.abc import Sequence

from pydantic_ai import ModelMessage, ModelMessagesTypeAdapter


def length_of(messages: Sequence[ModelMessage]) -> int:
    """In characters, as the messages are stored: a little more than the model is shown."""
    return len(ModelMessagesTypeAdapter.dump_json(list(messages)).decode())
