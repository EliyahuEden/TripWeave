"""What every route module shares: the app's settings and the request dependencies built in `main.create_app`."""

import hashlib
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from threading import Event
from typing import Any

from pwdlib import PasswordHash

passwords = PasswordHash.recommended()
COOKIE = "tripweave_session"
SESSION_LENGTH = timedelta(days=14)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


@dataclass(frozen=True)
class AppContext:
    engine: Any
    redis: Any
    worker_wake: Event
    cookie: str
    secure: bool
    require_verified: bool
    mail: Any
    production: bool
    schema_heads: Any
    allowed_origins: set[str]
    embedded_planner: bool
    DB: Any  # Annotated[Session, Depends(database)]: the request's database session
    Actor: Any  # Annotated[User, Depends(current_user)]: the signed-in user
    set_session: Callable
    finish: Callable
    database: Callable
    current_user: Callable
