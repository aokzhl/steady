"""A feature names only its own tables in SQL. The check of the imports does not see the strings."""

import ast
import os
import re
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.util import CommandError
from conftest import FOCUS_ROOT
from sqlalchemy import create_engine, text

from focus.task_changes.tables import TASK_TABLES

SOURCE = Path(FOCUS_ROOT, "src", "focus")
OWNED = {
    "task_changes": {table.name for table in TASK_TABLES} | {"task_operations"},
    "assistant_texts": {"unsent_texts", "text_indexes", "text_changes"},
}
"""The tables and the sequences of each feature. The rest of the package has none."""


def strings(source: str) -> Iterator[ast.Constant]:
    """The strings of a module, the parts of f-strings too, without docstrings and the keys of dictionaries,
    which are the names of parameters."""
    tree = ast.parse(source)
    skipped = {
        id(node.value) for node in ast.walk(tree) if isinstance(node, ast.Expr)
    } | {
        id(key)
        for node in ast.walk(tree)
        if isinstance(node, ast.Dict)
        for key in node.keys
    }
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and id(node) not in skipped
        ):
            yield node


def foreign_tables(source: str, feature: str) -> list[tuple[int, str]]:
    """The tables of other features that the module names, with their lines."""
    foreign = set().union(*OWNED.values()) - OWNED.get(feature, set())
    # `:tasks` is a parameter.
    name = re.compile(rf"(?<![\w:])({'|'.join(sorted(foreign))})(?!\w)", re.IGNORECASE)
    return [
        (node.lineno, found.lower())
        for node in strings(source)
        for found in name.findall(str(node.value))
    ]


def test_no_feature_names_a_table_of_another_in_its_sql():
    named = {
        str(path.relative_to(SOURCE)): found
        for path in SOURCE.rglob("*.py")
        if (
            found := foreign_tables(
                path.read_text(encoding="utf-8"),
                path.relative_to(SOURCE).parts[0],
            )
        )
    }
    assert named == {}


@pytest.mark.parametrize(
    ("feature", "source", "found"),
    [
        ("assistant_texts", 'text("SELECT id FROM tasks WHERE id = :id")', ["tasks"]),
        ("assistant_texts", 'text(f"SELECT 1 FROM {own}, tasks t")', ["tasks"]),
        ("assistant_texts", 'TABLE = "profiles"', ["profiles"]),
        ("task_changes", 'text("DELETE FROM Unsent_Texts")', ["unsent_texts"]),
        ("a_new_feature", "text(\"SELECT nextval('text_changes')\")", ["text_changes"]),
        ("task_changes", 'text("SELECT id FROM tasks")', []),
        ("assistant_texts", 'text("SELECT :tasks", {"tasks": []})', []),
        ("assistant_texts", '"""Of the tasks."""', []),
    ],
)
def test_the_check_finds_a_table_of_another_feature(feature, source, found):
    assert [name for _, name in foreign_tables(source, feature)] == found


def test_every_table_has_one_owner(database_url):
    engine = create_engine(database_url)
    with engine.connect() as connection:
        # Without the sequences that belong to a column.
        tables = connection.scalars(
            text(
                """
                SELECT relname FROM pg_class
                WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm', 'S')
                    AND relname <> 'alembic_version' AND NOT EXISTS (
                        SELECT FROM pg_depend
                        WHERE objid = pg_class.oid AND relkind = 'S' AND deptype IN ('a', 'i')
                    )
                """
            )
        ).all()
    engine.dispose()
    assert sorted(tables) == sorted(name for own in OWNED.values() for name in own)


def test_alembic_refuses_to_compare_the_database_with_no_description(
    database_url, monkeypatch
):
    """`check` compares as `revision --autogenerate` does, and would write no migration."""
    monkeypatch.setenv("FOCUS_DATABASE_URL", database_url)
    with pytest.raises(CommandError, match="does not provide a MetaData object"):
        command.check(Config(os.path.join(FOCUS_ROOT, "alembic.ini")))
