import os
from pathlib import Path

from sqlalchemy import create_engine, event

DEFAULT_DATABASE = Path(__file__).resolve().parents[1] / "tripweave.sqlite3"


def database_url() -> str:
    value = os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_DATABASE.as_posix()}")
    if value.startswith(("postgres://", "postgresql://")):
        return "postgresql+psycopg://" + value.split("://", 1)[1]
    return value


def make_engine(url: str):
    engine = create_engine(url, pool_pre_ping=True)
    if engine.dialect.name == "sqlite":
        @event.listens_for(engine, "connect")
        def enable_constraints(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

    return engine
