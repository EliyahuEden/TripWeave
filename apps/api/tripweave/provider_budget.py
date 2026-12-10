import logging
import os
from collections import Counter
from threading import Lock
from contextlib import nullcontext
from datetime import UTC, datetime

from sqlalchemy import Connection, Engine, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from .models import ProviderDailyBudget
from .provider_http import ProviderUnavailable


LOG = logging.getLogger("uvicorn.error")
# Totals per cost key since the server started, logged so a run's spending can be split by provider.
spent: Counter[str] = Counter()
_spent_lock = Lock()


class DailyLimitReached(ProviderUnavailable):
    """The daily allowance cannot cover this reservation."""


def configured_micros(key: str) -> int:
    value = os.getenv(key, "")
    if not (value.isascii() and value.isdecimal() and len(value) <= 12 and int(value) > 0):
        raise ProviderUnavailable()
    return int(value)


def reserve(engine: Engine | Connection, cost_key: str, units: int = 1):
    cost = configured_micros(cost_key) * units
    maximum = configured_micros("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS")
    if cost > maximum:
        raise DailyLimitReached()
    day = datetime.now(UTC).date()
    table = ProviderDailyBudget.__table__
    insert = sqlite_insert if engine.dialect.name == "sqlite" else pg_insert
    with (nullcontext(engine) if isinstance(engine, Connection) else engine.begin()) as connection:
        connection.execute(insert(table).values(date=day, reserved_micros=0).on_conflict_do_nothing())
        result = connection.execute(update(table).where(table.c.date == day, table.c.reserved_micros <= maximum - cost)
                                    .values(reserved_micros=table.c.reserved_micros + cost))
        if result.rowcount != 1:
            raise DailyLimitReached()
    with _spent_lock:
        spent[cost_key] += cost
        total = spent[cost_key]
    LOG.info("Budget: %s x%d = %d micros (%d since start)", cost_key, units, cost, total)
