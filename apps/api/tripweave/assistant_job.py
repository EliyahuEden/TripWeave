"""Trip-level ownership across API processes. Only a matching owner can release or write."""

import hashlib
import json
import logging
from datetime import timedelta
from uuid import uuid4

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from . import trips
from .models import Trip

LOG = logging.getLogger(__name__)


def fingerprint(actor, payload):
    return hashlib.sha256(json.dumps([actor, payload], sort_keys=True).encode()).hexdigest()


def previous(engine, trip_id, key, signature):
    if not key:
        return None
    with Session(engine) as db:
        trip = db.get(Trip, trip_id)
        if not trip:
            return None
        for record in trip.planning_keys or []:
            if not isinstance(record, dict) or record["key"] != key:
                continue
            if record["signature"] != signature:
                return {"type": "error", "message": "This request key belongs to a different request."}
            if record.get("result"):
                return {**record["result"], "replayed": True}
            if trip.planning_owner == record["owner"] and trip.planning_until > trips.now():
                return {"type": "error", "pending": True, "message": "This request is still running. Check again shortly."}
            return {"type": "error", "message": "This request stopped. Check the saved trip before starting a new request."}
    return None


def note_planning(engine, trip_id: str, token: str, planning: dict, had: dict) -> None:
    """Keep the days a request queued with its job, so days not yet started still show after an interruption."""
    with Session(engine) as db:
        trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.planning_owner == token).with_for_update())
        if not trip or not planning:
            return
        fields = {"planning": planning, "had": had, "at": trips.now().isoformat()}
        trip.planning_keys = [dict(row, **fields) if isinstance(row, dict) and row["owner"] == token else row
                              for row in trip.planning_keys or []]
        db.commit()


def complete(db, trip_id, token, result):
    # Store a pointer in the same transaction as the answer, never a copy of the traveller's prompt.
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.planning_owner == token).with_for_update())
    if trip and trip.planning_keys:
        trip.planning_keys = [dict(row, result=result) if isinstance(row, dict) and row["owner"] == token else row
                              for row in trip.planning_keys]


def acquire(engine, trip_id: str, key: str | None = None, seconds: int = 300, signature=None) -> str | None:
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
            if any((row["key"] if isinstance(row, dict) else row) == key for row in keys):
                LOG.info("Duplicate assistant request")
                return None
            # Remember even an interrupted request, which may already have saved a partial result.
            record = {"key": key, "owner": token, "signature": signature}
            trip.planning_keys = [*keys[-31:], record]
        db.commit()
    return token


def release(engine, trip_id: str, token: str) -> None:
    with Session(engine) as db:
        db.execute(update(Trip).where(Trip.id == trip_id, Trip.planning_owner == token)
                   .values(planning_owner=None, planning_until=None))
        db.commit()
