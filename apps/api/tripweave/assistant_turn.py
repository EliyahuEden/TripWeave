"""One assistant turn's state: the trip being edited, the places found so far, and the city of each day."""

import re
import threading
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from . import city_index, day_routes, intercity, itinerary_edits, place_search
from .models import Activity, AssistantMessage

HISTORY = 12


class StopContext(BaseModel):
    activity_id: str = Field(min_length=1, max_length=80)
    intent: Literal["nearby_food", "alternatives"]


class RefCounter:
    """Place refs (P1, P2, ...) shared by turns that run at the same time, so two days never give one ref two places."""

    def __init__(self, start: int):
        self.revision: int | None = None
        self._next = start
        self._lock = threading.Lock()

    def take(self) -> int:
        with self._lock:
            value, self._next = self._next, self._next + 1
            return value


class Turn:
    def __init__(self, engine: Engine, trip_id: str, actor_id: str, places: place_search.PlacesProvider | None,
                 routes: day_routes.RoutesProvider | None = None):
        self.engine = engine
        self.routes_provider = routes
        self.trip_id = trip_id  # where edits go: the trip, or its private copy while a change awaits review
        self.home_id = trip_id  # the trip itself: its conversation and outline
        self.aliases: dict[str, str] = {}  # the trip's stop ids to the copy's, while working on a copy
        self.actor_id = actor_id
        self.places_provider = places
        self.cards: dict[str, dict] = {}          # ref -> place card shown to the traveller
        self.refs: dict[str, itinerary_edits.PlaceRef] = {}
        self.next_ref = 1
        self.changes: list[str] = []
        self.warnings: list[str] = []
        self.visit_checks: dict[str, list[str]] = {}
        self.step_free = False
        self.hotels_added = 0
        self.base_revision: int | None = None
        self.applied_revision: int | None = None
        self.sample_only = places is None
        self.context: StopContext | None = None
        self.searched_refs: set[str] = set()
        self.request_text = ""
        self.touched_days: set[int] = set()  # days this turn added to or edited
        self.reply_gate = 0  # how many times a reply was sent back to fix open problems
        self.reported: set[str] = set()  # check messages already shown this turn, so each is raised once, not every round
        self.use_outline = True  # the outline run itself plans from scratch and must not resolve old outline places
        self.counter: RefCounter | None = None
        self.owner: str | None = None
        self.expected_revision: int | None = None

        self.assigned_date: date | None = None
        self.refusal: str | None = None
        self.requires: dict[str, dict] = {}  # date -> what it takes to call that requested day done
        self.rereads = 0
        self.save_attempted = False
        self.unavailable = False  # a provider was down or over budget during this turn
        self.trip_changes: list[dict] = []  # trip-level changes proposed this turn, waiting for the traveller

    def check_scope(self, db, trip, operations):
        if not self.assigned_date:
            return
        days = itinerary_edits.trip_days(db, trip)
        ids = {op.get("activity_id") for op in operations if isinstance(op, dict)
               and isinstance(op.get("activity_id"), str)}
        local = set(db.scalars(select(Activity.id).where(Activity.trip_id == trip.id,
                        Activity.day == self.assigned_date, Activity.id.in_(ids)))) if ids else set()
        # Validate the entire submitted set before filtering or repairing individual operations.
        for op in operations:
            if not isinstance(op, dict):
                raise itinerary_edits.EditError("Invalid operation.")
            day = op.get("day")
            destination = op.get("action") in ("add", "move", "clear_day")
            source = op.get("action") in ("move", "retime", "remove", "replace")
            if ((destination or day is not None) and
                    (type(day) is not int or not 1 <= day <= len(days) or days[day - 1] != self.assigned_date)
                    or source and (not isinstance(op.get("activity_id"), str) or op["activity_id"] not in local)):
                self.refusal = "This worker can only change its assigned day."
                raise itinerary_edits.EditError(self.refusal)

    def apply(self, db, trip, actor, operations, refs, **checks):
        self.check_scope(db, trip, operations)
        # All repair and gap-fill writes share the same fence as model-initiated changes.
        if self.trip_id == self.home_id and self.owner:
            db.info["planning_owner"] = self.owner
            expected = self.counter.revision if self.counter else self.expected_revision
            if expected is not None and expected != trip.revision:
                self.refusal = "The trip changed during planning. Review the saved days before continuing."
                raise itinerary_edits.EditError(self.refusal)
        return itinerary_edits.apply(db, trip, actor, operations, refs, **checks)

    def commit(self, db, trip):
        revision = trip.revision
        db.commit()
        self.expected_revision = revision
        if self.counter:
            self.counter.revision = revision

    def remember(self, card: dict, ref_value: itinerary_edits.PlaceRef) -> str:
        for ref, existing in self.cards.items():
            if existing.get("provider_id") and existing.get("provider_id") == card.get("provider_id"):
                return ref
        if self.counter:
            ref = f"P{self.counter.take()}"
        else:
            ref = f"P{self.next_ref}"
            self.next_ref += 1
        self.cards[ref] = card | {"ref": ref}
        self.refs[ref] = ref_value
        return ref

    def load_history(self, db: Session, before: datetime | None = None) -> list[dict]:
        query = select(AssistantMessage).where(AssistantMessage.trip_id == self.home_id)
        if before is not None:
            query = query.where(AssistantMessage.created_at < before)
        rows = list(db.scalars(query.order_by(AssistantMessage.created_at.desc()).limit(HISTORY)))[::-1]
        items = []
        for row in rows:
            content = row.content or {}
            for ref, card in (content.get("places") or {}).items():
                if ref not in self.cards and isinstance(card, dict):
                    self.cards[ref] = card
                    self.refs[ref] = _ref_from_card(card)
                    if (number := re.fullmatch(r"P(\d+)", ref)):
                        self.next_ref = max(self.next_ref, int(number[1]) + 1)
            if row.role == "user":
                items.append({"role": "user", "content": str(content.get("text", ""))[:4000]})
            else:
                summary = content.get("text", "")
                titles = "; ".join(section.get("title", "") for section in content.get("sections") or [])
                refs = ", ".join(f"{ref}={card.get('name')}" for ref, card in (content.get("places") or {}).items())
                items.append({"role": "assistant", "content": f"{summary}\n[sections: {titles}]\n[places: {refs}]"[:4000]})
        return items


def _ref_from_card(card: dict) -> itinerary_edits.PlaceRef:
    return itinerary_edits.PlaceRef(
        name=card.get("name", "Place"), kind=card.get("kind", "attraction"),
        latitude=float(card.get("latitude", 0)), longitude=float(card.get("longitude", 0)),
        provider_place_id=card.get("provider_id") if card.get("source") != "sample" else None,
        category=card.get("category"), duration_minutes=card.get("duration_minutes"),
    )




FAR_FROM_CITY_METERS = 60_000
# A trip that likes waterfalls, glaciers or national parks gets whole days a drive away from the city.
DAY_TRIP_METERS = 150_000
DAY_TRIP_FROM_METERS = 25_000  # stops this far from the city centre make a day a day trip
MAX_COMPARED_LEGS = 10


def _day_cities(destinations: list[str], stage_list: list[dict] | None, days: list) -> list[str | None]:
    """The city of each day: saved stages when there are any, otherwise an even split of the destinations."""
    result: list[str | None] = [None] * len(days)
    stages = [stage for stage in stage_list or [] if stage.get("kind", "stay") == "stay"]
    for index, day in enumerate(days):
        stage = next((item for item in stages if item["start_date"] <= day.isoformat() <= item["end_date"]), None)
        if stage:
            result[index] = stage["destination"]
    if stages or len(destinations) < 2:
        return [city or (destinations[0] if len(destinations) == 1 else None) for city in result]
    ranges = intercity.split_days(days[0], days[-1], destinations) if days else None
    for index, day in enumerate(days):
        for city, (first, last) in zip(destinations, ranges or []):
            if first <= day <= last:
                result[index] = city
    return result


def _city_point(name: str | None) -> day_routes.Stop | None:
    city = next(iter(city_index.search(name)), None) if name else None
    return day_routes.Stop(id="city", latitude=city.latitude, longitude=city.longitude) if city else None
