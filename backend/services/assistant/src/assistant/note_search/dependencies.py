import os
from typing import Annotated

from fastapi import Depends

from assistant.consent.dependencies import ShownText
from assistant.core.database import Database
from assistant.llm.dependencies import ConfiguredEmbedder
from assistant.note_search.internal_api import InternalAccess, internal_access_from
from assistant.note_search.search import NoteSearch
from assistant.note_search.vectors import Indexer, Vectors
from assistant.spending.dependencies import SpendingService


def shared_vectors(embedder: ConfiguredEmbedder, spending: SpendingService) -> Vectors:
    return Vectors(embedder, spending)


SharedVectors = Annotated[Vectors, Depends(shared_vectors, scope="lifespan")]


def shared_search(engine: Database, vectors: SharedVectors) -> NoteSearch:
    return NoteSearch(engine, vectors)


SearchService = Annotated[NoteSearch, Depends(shared_search, scope="lifespan")]


def shared_indexer(
    engine: Database, vectors: SharedVectors, text: ShownText
) -> Indexer:
    return Indexer(engine, vectors, text)


TextIndexer = Annotated[Indexer, Depends(shared_indexer, scope="lifespan")]


def configured_access() -> InternalAccess | None:
    return internal_access_from(os.environ)


ConfiguredAccess = Annotated[
    InternalAccess | None, Depends(configured_access, scope="lifespan")
]
