"""The private copy a turn edits when the trip already has stops: holding a big change for review, or applying a small one."""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from . import assistant_preview, change_review, itinerary_checks, itinerary_edits
from .assistant_turn import Turn
from .models import AssistantMessage, Trip


def waiting_previews(db: Session, trip_id: str) -> list[AssistantMessage]:
    """Answers whose change is held on a copy, waiting for the traveller."""
    rows = db.scalars(select(AssistantMessage).where(AssistantMessage.trip_id == trip_id, AssistantMessage.role == "assistant",
                                                     AssistantMessage.state.is_(None))
                      .order_by(AssistantMessage.created_at.desc()))
    return [row for row in rows if ((row.content or {}).get("preview") or {}).get("status") == "waiting"]


def set_preview(row: AssistantMessage, status: str) -> None:
    row.content = {**row.content, "preview": {**row.content["preview"], "status": status}}


def _drop_copy(engine: Engine, work: dict | None) -> None:
    if work:
        with Session(engine) as db:
            assistant_preview.drop(db, work["copy"])
            db.commit()


def _working_copy(db: Session, trip_id: str, actor_id: str, base: int) -> dict | None:
    """The copy this turn edits: the one a change under review is on (asking again refines it), else a new one when the
    trip has stops to protect. A copy made before the trip changed is out of date and is dropped."""
    waiting = waiting_previews(db, trip_id)
    assistant_preview.drop_unused(db, trip_id, {row.content["preview"].get("copy") for row in waiting})
    for row in waiting:
        held = row.content["preview"]
        if held.get("base_revision") == base and db.get(Trip, held.get("copy")) is not None:
            # Questions and failed refinements must leave the actionable proposal intact.
            copy, mapping = assistant_preview.copy_trip(db, db.get(Trip, held["copy"]), actor_id)
            ids = {key: held["ids"][old] for key, old in mapping.items() if old in held["ids"]}
            return {"copy": copy, "ids": ids, "previous": row.id, "initial": change_review.snapshot(db, copy)}
        assistant_preview.drop(db, held.get("copy") or "")
        set_preview(row, "dropped")
    if not assistant_preview.has_plan(db, trip_id):
        return None
    copy, ids = assistant_preview.copy_trip(db, db.get(Trip, trip_id), actor_id)
    return {"copy": copy, "ids": ids}


def _settle_copy(engine: Engine, turn: Turn, work: dict, before: dict, base: int, content: dict) -> tuple[bool, dict | None]:
    """After a turn on a copy: drop it when nothing changed, copy a small change onto the trip, or hold a major one for
    review. Returns whether the change is held, and the event that tells the page the trip changed."""
    with Session(engine, expire_on_commit=False) as db:
        trip = db.get(Trip, turn.home_id)
        ids = work["ids"]
        raw = change_review.snapshot(db, work["copy"])
        after = {ids.get(key, key): stop for key, stop in raw.items()}
        found = change_review.review(before, after, itinerary_edits.trip_days(db, trip)) if turn.applied_revision else None
        turn.trip_id, turn.base_revision, turn.applied_revision = turn.home_id, None, None
        if found is None or raw == work.get("initial"):
            if content.get("changes"):
                content.update(changes=[], text="No changes were saved.")
            assistant_preview.drop(db, work["copy"])
            db.commit()
            return False, None
        # What to look at before approving: read from the copy, while it still holds the proposed days.
        for entry in found["days"]:
            entry["checks"] = [warning["message"] for warning in itinerary_checks.day_warnings(
                [stop for stop in raw.values() if stop["day"] == entry["date"]], turn.request_text)]
        content["review"] = found
        if found["size"] == "major" or work.get("previous"):
            found["size"] = "major"
            content["preview"] = {"status": "waiting", "copy": work["copy"], "ids": ids, "base_revision": base}
            db.commit()
            return True, None
        try:
            if turn.owner:
                db.info["planning_owner"] = turn.owner
            assistant_preview.apply(db, trip, work["copy"], ids, base, turn.actor_id)
        except HTTPException as error:
            db.rollback()
            assistant_preview.drop(db, work["copy"])
            db.commit()
            content["warnings"] = [*content.get("warnings", []), str(error.detail)]
            content["changes"] = []
            return False, None
        assistant_preview.drop(db, work["copy"])
        db.commit()
        turn.base_revision, turn.applied_revision = base, trip.revision
        return False, {"type": "itinerary", "revision": trip.revision, "changes": content.get("changes") or []}
