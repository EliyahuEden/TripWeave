from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import day_routes, provider_budget
from .evidence import PlanningSnapshot
from .feasibility import Fact, Stop, usable_travel
from .models import Place
from .optimizer import Optimization, optimize_day


def day_matrix(db: Session, plan: PlanningSnapshot, stops: tuple[Stop, ...], *, editing: bool = False,
               live: frozenset[tuple[str, str]] | None = None
               ) -> tuple[dict[tuple[str, str], Fact[int]], dict[str, Place]]:
    if not 2 <= len(stops) <= day_routes.MAX_MATRIX_STOPS:
        return {}, {}
    places = {place.id: place for place in db.scalars(select(Place).where(Place.id.in_({stop.place_id for stop in stops})))}
    mapped = [day_routes.Stop(id=stop.id, latitude=place.latitude, longitude=place.longitude)
              for stop in stops if (place := places.get(stop.place_id)) is not None
              and place.latitude is not None and place.longitude is not None]
    day = stops[0].day
    if not editing and len(mapped) != len(stops):
        return {}, places
    needs_live = live != frozenset() and editing or (
        sum(stop.start is None for stop in stops) >= 2 and any(
            a.place_id != b.place_id and not usable_travel(plan.travel.get((a.place_id, b.place_id, day)), plan.at)
            for a in stops for b in stops
        )
    )
    engine = db.get_bind()
    # SQLite permits only one writer, so an assistant edit reserves matrix costs on its own connection.
    budget = db.connection() if editing and engine.dialect.name == "sqlite" else engine
    matrix = day_routes.travel_matrix(day_routes.configured() if needs_live else None, mapped, day, plan.zone_for(day),
                                     lambda key, units: provider_budget.reserve(budget, key, units), plan.at, live)
    return matrix, places


def reorder(plan: PlanningSnapshot, stops: tuple[Stop, ...], day: date, matrix: dict[tuple[str, str], Fact[int]],
            places: dict[str, Place], *, flexible_ids: frozenset[str] = frozenset()) -> Optimization:
    return optimize_day(stops, plan.locks, plan.zone_for(day), at=plan.at, openings=plan.openings, travel=plan.travel,
                        commitments=plan.rules.commitments, matrix=matrix or None,
                        fixed_ids=frozenset(stop.id for stop in stops if stop.start is not None and stop.id not in flexible_ids),
                        food_ids=frozenset(stop.id for stop in stops
                                           if stop.place_id in places and places[stop.place_id].category == "Food"))


def source_label(sources: frozenset[str]) -> str | None:
    if day_routes.SOURCE in sources:
        return day_routes.SOURCE if len(sources) == 1 else "Google Maps and other estimates"
    return "Travel estimates" if sources else None
