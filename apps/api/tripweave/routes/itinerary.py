"""Editing the itinerary: stops, moves and whole-day changes."""

from datetime import date, time

from fastapi import FastAPI, HTTPException
from sqlalchemy import select

from .. import assistant, day_order, itinerary_edits, schemas, trip_copy, trips
from ..catalog import CATALOG
from .context import AppContext
from ..models import Activity, Place


def register(app: FastAPI, ctx: AppContext) -> None:
    DB, Actor, finish = ctx.DB, ctx.Actor, ctx.finish

    @app.post("/api/v1/trips/{trip_id}/activities", status_code=201)
    def add_activity(trip_id: str, data: schemas.ActivityCreate, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "activity.created")
        trips.require_day(db, trip_id, data.day)
        if data.sample_id is not None:
            entry = CATALOG.get(data.sample_id)
            if entry is None:
                raise HTTPException(404, "Sample place not found.")
            place = trips.save_place(db, trip_id, entry.model_dump(exclude={"id", "duration_minutes"}), "sample")
        else:
            place = trips.save_place(db, trip_id, data.place.model_dump(), "manual")
        existing = trips.activity_rows(db, trip_id, data.day)
        db.add(Activity(trip_id=trip_id, place_id=place.id, position=len(existing),
                        **data.model_dump(exclude={"sample_id", "place", "revision"})))
        return finish(db, trip, role)

    @app.put("/api/v1/trips/{trip_id}/activities/{activity_id}")
    def edit_activity(trip_id: str, activity_id: str, data: schemas.ActivityUpdate,
                      user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "activity.updated")
        activity = trips.get_activity(db, trip_id, activity_id)
        if activity.locked and (activity.start_time != data.start_time or activity.duration_minutes != data.duration_minutes):
            raise HTTPException(409, "Unlock this activity before changing its schedule.")
        for key, value in data.model_dump(exclude={"revision"}).items():
            setattr(activity, key, value)
        return finish(db, trip, role)

    @app.put("/api/v1/trips/{trip_id}/activities/{activity_id}/location")
    def locate_activity(trip_id: str, activity_id: str, data: schemas.ActivityLocation,
                        user: Actor, db: DB) -> schemas.TripView:
        """Give a visit that has no coordinates its place on the map. Its schedule, notes and lock stay as they are."""
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "activity.located")
        activity = trips.get_activity(db, trip_id, activity_id)
        place = db.get(Place, activity.place_id)
        if place.latitude is not None:
            raise HTTPException(422, "This visit already has a location.")
        # Another visit may point at the same saved place; only the one asked about is changed.
        if db.scalar(select(Activity.id).where(Activity.place_id == place.id, Activity.id != activity.id).limit(1)):
            place = trips.save_place(db, trip_id, {"name": place.name, "category": place.category}, place.source)
            activity.place_id = place.id
        place.latitude, place.longitude = data.latitude, data.longitude
        place.provider_place_id = data.provider_place_id
        return finish(db, trip, role)

    @app.post("/api/v1/trips/{trip_id}/activities/{activity_id}/move")
    def move(trip_id: str, activity_id: str, data: schemas.MoveActivity, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "activity.moved")
        activity = trips.get_activity(db, trip_id, activity_id)
        if activity.locked and activity.day != data.day:
            raise HTTPException(409, "Unlock this activity before moving it to another day.")
        trips.require_day(db, trip_id, data.day)
        old_day = activity.day
        target = [row for row in trips.activity_rows(db, trip_id, data.day) if row.id != activity_id]
        if data.position > len(target):
            raise HTTPException(422, "Choose a valid position in the destination day.")
        if old_day != data.day:
            for index, row in enumerate(row for row in trips.activity_rows(db, trip_id, old_day) if row.id != activity_id):
                row.position = index
        activity.day = data.day
        position = data.position
        if old_day != data.day and position == len(target):
            # "Move to another day" lands at the end; a stop whose time is free there keeps it and takes its place.
            position = day_order.slot(db, trip, data.day, activity, target)
        target.insert(position, activity)
        for index, row in enumerate(target):
            row.position = index
        retimed, note = day_order.apply(db, trip, data.day, target)
        view = finish(db, trip, role)
        view.retimed, view.time_note = retimed or None, note
        return view

    @app.post("/api/v1/trips/{trip_id}/days/swap")
    def swap_days(trip_id: str, data: schemas.SwapDays, user: Actor, db: DB) -> schemas.TripView:
        # Trades two days' plans, as for a rainy day: each stop keeps its time and order. The hotel stays, since it
        # belongs to the night, not the plan; days in different cities would put each plan in the wrong city.
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        if data.first == data.second:
            raise HTTPException(422, "Choose two different days.")
        trips.require_day(db, trip_id, data.first)
        trips.require_day(db, trip_id, data.second)
        days = itinerary_edits.trip_days(db, trip)
        cities = dict(zip(days, assistant._day_cities(trips.summary(db, trip, role).destinations, trip.stages, days)))
        if cities.get(data.first) != cities.get(data.second):
            raise HTTPException(409, "These days are in different cities, so their plans can't be swapped.")
        stays = {row.id for row in db.scalars(select(Place).where(Place.trip_id == trip_id, Place.category == "Stay"))}
        plans = {day: [row for row in trips.activity_rows(db, trip_id, day) if row.place_id not in stays]
                 for day in (data.first, data.second)}
        if any(row.locked for rows in plans.values() for row in rows):
            raise HTTPException(409, "Unlock the locked stops on these days before swapping them.")
        trips.bump(db, trip, data.revision, user.id, "itinerary.days_swapped")
        for day, other in ((data.first, data.second), (data.second, data.first)):
            for row in plans[day]:
                row.day = other
        db.flush()
        for day in (data.first, data.second):
            for index, row in enumerate(sorted(trips.activity_rows(db, trip_id, day),
                                               key=lambda row: (row.start_time is None, row.start_time or time(), row.position))):
                row.position = index
        return finish(db, trip, role)

    @app.post("/api/v1/trips/{trip_id}/days/{day}/copy")
    def copy_day(trip_id: str, day: date, data: schemas.CopyDay, user: Actor, db: DB) -> schemas.TripView:
        source, _ = trips.trip_access(db, trip_id, user.id)
        trips.require_day(db, trip_id, day)
        target, role = trips.trip_access(db, data.target_trip_id, user.id, write=True)
        trips.require_day(db, target.id, data.target_day)
        trips.bump(db, target, data.revision, user.id, "itinerary.day_copied")
        trip_copy.copy_day(db, source, day, target, data.target_day)
        return finish(db, target, role)

    @app.post("/api/v1/trips/{trip_id}/days/{day}/delay")
    def delay_day(trip_id: str, day: date, data: schemas.DelayDay, user: Actor, db: DB) -> schemas.TripView:
        # "Running late": the stop you are heading to and every timed stop after it move later together. Locked stops
        # are bookings, so they keep their time even if the day now runs into them.
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        rows = trips.activity_rows(db, trip_id, day)
        start = next((row for row in rows if row.id == data.from_id), None)
        if start is None or start.start_time is None:
            raise HTTPException(422, "Choose a timed stop on this day.")
        moving = [row for row in rows if not row.locked and row.start_time is not None and row.start_time >= start.start_time]
        if not moving:
            raise HTTPException(409, "The rest of this day is locked, so nothing can move.")
        late = [row for row in moving
                if row.start_time.hour * 60 + row.start_time.minute + data.minutes + row.duration_minutes > 24 * 60]
        if late:
            raise HTTPException(422, f"That would push {db.get(Place, late[-1].place_id).name} past midnight.")
        trips.bump(db, trip, data.revision, user.id, "itinerary.day_delayed")
        for row in moving:
            minutes = row.start_time.hour * 60 + row.start_time.minute + data.minutes
            row.start_time = time(minutes // 60, minutes % 60)
        db.flush()
        for index, row in enumerate(sorted(trips.activity_rows(db, trip_id, day),
                                           key=lambda row: (row.start_time is None, row.start_time or time(), row.position))):
            row.position = index
        return finish(db, trip, role)

    @app.delete("/api/v1/trips/{trip_id}/activities/{activity_id}")
    def remove(trip_id: str, activity_id: str, data: schemas.Revision, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "activity.deleted")
        activity = trips.get_activity(db, trip_id, activity_id)
        if activity.locked:
            raise HTTPException(409, "Unlock this activity before removing it.")
        place = db.get(Place, activity.place_id)
        day = activity.day
        db.delete(activity)
        db.flush()
        db.delete(place)
        for index, row in enumerate(trips.activity_rows(db, trip_id, day)):
            row.position = index
        return finish(db, trip, role)
