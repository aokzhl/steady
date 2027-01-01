"""
Every table of the sso database, for the migrations: `alembic revision --autogenerate` would propose
to drop a table missing here.
"""

from sso.accounts import tables as accounts
from sso.core.database import Base
from sso.providers import tables as providers
from sso.sessions import tables as sessions

__all__ = ["accounts", "metadata", "providers", "sessions"]

metadata = Base.metadata
