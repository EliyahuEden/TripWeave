"""Moving a trip from the placeholder dates of a flexible request to the dates its traveller chooses."""

from datetime import date, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import commitments, place_search, schemas, trips
from .models import Activity, HoursEstimate, ItineraryVersion, Place, TransitEstimate, Trip, TripDay


def choose(db: Session, trip: Trip, data: schemas.ChooseDates, user_id: str) -> str | None:
    """Shift days and stages so each stop keeps its day number. Returns a warning about closing days, if any is known."""
    trips.bump(db, trip, data.revision, user_id, "trip.dates_chosen")
    shift = data.start_date - trip.start_date
    end = trip.end_date + shift
    move = lambda value: str(date.fromisoformat(value) + shift)
    stages = [{**stage, "start_date": move(stage["start_date"]), "end_date": move(stage["end_date"])}
              for stage in trip.stages or []]
    # Real bookings keep their own times, so the chosen dates have to cover them.
    commitments.require_covered(db, trip.id, commitments.calendar(data.start_date, end, trip.timezone, trips.stage_zones(stages)))
    if shift:
        # Estimates were recorded for the placeholder dates; on another date they would sit on the wrong stop or day.
        for estimate in (HoursEstimate, TransitEstimate):
            db.execute(delete(estimate).where(estimate.trip_id == trip.id))
        old = set(db.scalars(select(TripDay.date).where(TripDay.trip_id == trip.id)))
        db.add_all(TripDay(trip_id=trip.id, date=day + shift) for day in old if day + shift not in old)
        db.flush()
        for activity in db.scalars(select(Activity).where(Activity.trip_id == trip.id)):
            activity.day += shift
        db.flush()
        kept = {day + shift for day in old}
        db.execute(delete(TripDay).where(TripDay.trip_id == trip.id, TripDay.date.in_(old - kept)))
        # Saved versions name the old dates, so none of them can be restored any more.
        db.execute(delete(ItineraryVersion).where(ItineraryVersion.trip_id == trip.id))
        trip.start_date, trip.end_date, trip.stages = data.start_date, end, stages or trip.stages
    trip.placeholder_dates = False
    db.flush()
    return _closed(db, trip.id)


def _closed(db: Session, trip_id: str) -> str | None:
    """Stops whose recently fetched weekly hours say they are closed on their new day. Says nothing about the rest."""
    found = []
    rows = db.execute(select(Activity, Place).join(Place, Place.id == Activity.place_id).where(Activity.trip_id == trip_id)
                      .order_by(Activity.day, Activity.position))
    for activity, place in rows:
        hours = place_search.cached_visit_details(place.provider_place_id, activity.day.strftime("%A")).get("typical_hours")
        if hours and hours.casefold().startswith("closed"):
            found.append(f"{place.name} ({activity.day:%A})")
    return f"Listed as closed on their new day: {', '.join(found[:8])}. Check before you go." if found else None
