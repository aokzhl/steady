from sqlalchemy import (
    BigInteger,
    Column,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Identity,
    Index,
    Table,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import TSVECTOR
from sqlalchemy.types import UserDefinedType

from assistant.core.database import metadata


class Vector(UserDefinedType):
    """The type of pgvector, only written and compared here: `[1,2,3]` as text."""

    cache_ok = True

    def get_col_spec(self, **_: object) -> str:
        return "vector"

    def bind_processor(self, dialect: object):
        return lambda value: value and f"[{','.join(map(str, value))}]"


# The search index of an account that has consented. Deleting it deletes all it holds; the next one has another
# id, so what Focus still sends to this one gets nowhere.
text_indexes = Table(
    "text_indexes",
    metadata,
    Column("id", BigInteger, Identity(always=True), primary_key=True),
    Column("owner_id", Uuid, nullable=False, unique=True),
    Column(
        "created_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    ),
)

indexed_texts = Table(
    "indexed_texts",
    metadata,
    Column(
        "index_id",
        BigInteger,
        ForeignKey("text_indexes.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("task_id", Uuid, primary_key=True),
    # Grows with every text Focus sends of the task: an earlier one that comes later is dropped.
    Column("change", BigInteger, nullable=False),
    # None is a deleted task, of which only this row is left, for its earlier texts.
    Column("title", Text),
)

# What is searched: the title with a part of the note. A part without the vector of the present model waits for it.
text_parts = Table(
    "text_parts",
    metadata,
    Column("key", BigInteger, Identity(always=True), primary_key=True),
    Column("index_id", BigInteger, nullable=False),
    Column("task_id", Uuid, nullable=False),
    # The part of the note; empty for a task without one.
    Column("text", Text, nullable=False),
    Column("words", TSVECTOR, nullable=False),
    # Of any length: the setting names the model. The search goes over the parts of one account, so it needs no
    # index of vectors, which would find less than all.
    Column("vector", Vector),
    Column("vector_model", Text),
    Column(
        "retry_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    ),
    ForeignKeyConstraint(
        ["index_id", "task_id"],
        ["indexed_texts.index_id", "indexed_texts.task_id"],
        ondelete="CASCADE",
    ),
    Index("ix_text_parts_index_id_task_id", "index_id", "task_id"),
    Index(
        "ix_text_parts_without_vector",
        "key",
        postgresql_where=text("vector_model IS NULL"),
    ),
)
