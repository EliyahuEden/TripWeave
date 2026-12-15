import logging
import os
from collections import Counter
from threading import Lock
from contextlib import contextmanager, nullcontext
from contextvars import ContextVar
from datetime import UTC, datetime

from sqlalchemy import Connection, Engine, case, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from .models import ProviderAccountBudget, ProviderDailyBudget
from .provider_http import ProviderUnavailable


LOG = logging.getLogger("uvicorn.error")
# Totals per cost key since the server started, logged so a run's spending can be split by provider.
spent: Counter[str] = Counter()
_spent_lock = Lock()


class DailyLimitReached(ProviderUnavailable):
    """The daily allowance cannot cover this reservation."""


class AccountLimitReached(DailyLimitReached):
    """This account has used its own share of the day's allowance; others can still plan."""


# Whose spending a reservation counts against, besides the whole service's. Set for a request by `acting_user`, and by
# `on_account` where work runs apart from one (the planner worker).
account: ContextVar[str | None] = ContextVar("tripweave_account", default=None)
ACCOUNT_MAX = "TRIPWEAVE_PROVIDER_ACCOUNT_DAILY_MAX_MICROS"


@contextmanager
def on_account(account_id: str | None):
    token = account.set(account_id)
    try:
        yield
    finally:
        account.reset(token)


def _account_max() -> int | None:
    value = os.getenv(ACCOUNT_MAX, "")
    return int(value) if value.isascii() and value.isdecimal() and int(value) > 0 else None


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
    who, share = account.get(), _account_max()
    if who and share:
        try:
            _reserve_for(engine, who, day, cost, share)
        except AccountLimitReached:
            with (nullcontext(engine) if isinstance(engine, Connection) else engine.begin()) as connection:
                connection.execute(update(table).where(table.c.date == day).values(
                    reserved_micros=case((table.c.reserved_micros > cost, table.c.reserved_micros - cost), else_=0)))
            raise
    with _spent_lock:
        spent[cost_key] += cost
        total = spent[cost_key]
    LOG.info("Budget: %s x%d = %d micros (%d since start)", cost_key, units, cost, total)


def _reserve_for(engine, who: str, day, cost: int, share: int):
    if cost > share:
        raise AccountLimitReached()
    table = ProviderAccountBudget.__table__
    insert = sqlite_insert if engine.dialect.name == "sqlite" else pg_insert
    with (nullcontext(engine) if isinstance(engine, Connection) else engine.begin()) as connection:
        connection.execute(insert(table).values(date=day, account_id=who, reserved_micros=0).on_conflict_do_nothing())
        result = connection.execute(update(table).where(table.c.date == day, table.c.account_id == who,
                                                        table.c.reserved_micros <= share - cost)
                                    .values(reserved_micros=table.c.reserved_micros + cost))
        if result.rowcount != 1:
            raise AccountLimitReached()


def refund(engine: Engine | Connection, cost_key: str, micros: int):
    """Give back the part of a reservation a call did not use, once its real cost is known (never more than one unit)."""
    micros = min(micros, configured_micros(cost_key))
    if micros <= 0:
        return
    table = ProviderDailyBudget.__table__
    with (nullcontext(engine) if isinstance(engine, Connection) else engine.begin()) as connection:
        connection.execute(update(table).where(table.c.date == datetime.now(UTC).date()).values(
            reserved_micros=case((table.c.reserved_micros > micros, table.c.reserved_micros - micros), else_=0)))
    who = account.get()
    if who and _account_max():
        mine = ProviderAccountBudget.__table__
        with (nullcontext(engine) if isinstance(engine, Connection) else engine.begin()) as connection:
            connection.execute(update(mine).where(mine.c.date == datetime.now(UTC).date(), mine.c.account_id == who).values(
                reserved_micros=case((mine.c.reserved_micros > micros, mine.c.reserved_micros - micros), else_=0)))
    with _spent_lock:
        spent[cost_key] -= micros
        total = spent[cost_key]
    LOG.info("Budget: %s refund %d micros (%d since start)", cost_key, micros, total)
