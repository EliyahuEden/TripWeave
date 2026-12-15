import os
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, event

API_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATABASE = API_ROOT / "tripweave.sqlite3"


def expected_schema_heads() -> frozenset[str]:
    return frozenset(ScriptDirectory.from_config(Config(str(API_ROOT / "alembic.ini"))).get_heads())


def database_url() -> str:
    value = os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_DATABASE.as_posix()}")
    if value.startswith(("postgres://", "postgresql://")):
        return "postgresql+psycopg://" + value.split("://", 1)[1]
    return value


def make_engine(url: str):
    # SQLite waits 5 s for a write lock by default. Days planned side by side, each charging the shared daily budget on
    # every call, run past that; waiting longer, and letting readers work while one writes (WAL), keeps a day from dying.
    engine = create_engine(url, pool_pre_ping=True, **({"connect_args": {"timeout": 30}} if url.startswith("sqlite") else {}))
    if engine.dialect.name == "sqlite":
        @event.listens_for(engine, "connect")
        def enable_constraints(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA journal_mode=WAL")

    return engine
