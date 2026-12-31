"""
Every table of the database of the Assistant, for the migrations: `alembic revision --autogenerate` would propose
to drop a table missing here.
"""

from assistant.chats import tables as chats
from assistant.consent import tables as consent
from assistant.core.database import metadata
from assistant.note_search import tables as note_search
from assistant.spending import tables as spending

__all__ = ["chats", "consent", "metadata", "note_search", "spending"]
