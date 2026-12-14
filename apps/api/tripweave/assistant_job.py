"""Trip-level ownership across API processes. Only a matching owner can release or write."""

import logging
from datetime import timedelta
from uuid import uuid4

from sqlalchemy import or_, update
from sqlalchemy.orm import Session

from . import trips
from .models import Trip

LOG = logging.getLogger(__name__)


def acquire(engine, trip_id: str, key: str | None = None, seconds: int = 300) -> str | None:
    token = str(uuid4())
    now = trips.now()
    with Session(engine) as db:
        result = db.execute(update(Trip).where(
            Trip.id == trip_id, or_(Trip.planning_until.is_(None), Trip.planning_until <= now)
        ).values(planning_owner=token, planning_until=now + timedelta(seconds=seconds)))
        if not result.rowcount:
            LOG.info("Assistant job already active")
            return None
        if key:
            trip = db.get(Trip, trip_id)
            keys = trip.planning_keys or []
            if key in keys:
                LOG.info("Duplicate assistant request")
                return None
            # Remember even an interrupted request, which may already have saved a partial result.
            trip.planning_keys = [*keys[-31:], key]
        db.commit()
    return token


def release(engine, trip_id: str, token: str) -> None:
    with Session(engine) as db:
        db.execute(update(Trip).where(Trip.id == trip_id, Trip.planning_owner == token)
                   .values(planning_owner=None, planning_until=None))
        db.commit()
