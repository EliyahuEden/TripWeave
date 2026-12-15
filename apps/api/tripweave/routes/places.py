"""Place search and photos, travel times, weather, daylight and travel between cities."""

import os
from datetime import UTC, date, timedelta
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import RedirectResponse
from sqlalchemy import select

from .. import assistant, city_index, commitments, day_routes, intercity, operations, place_search, provider_budget, schemas, trips, walking_routes, weather
from .context import AppContext
from ..feasibility import unique_instant
from ..models import Activity, Place, Trip, TripMember
from ..provider_http import ProviderUnavailable


def register(app: FastAPI, ctx: AppContext) -> None:
    engine, redis, DB, Actor, finish = ctx.engine, ctx.redis, ctx.DB, ctx.Actor, ctx.finish

    @app.get("/api/v1/destinations/search")
    def search_destinations(q: Annotated[str, Query(min_length=2, max_length=120)]) -> list[city_index.City]:
        return city_index.search(q)

    @app.post("/api/v1/walking-route")
    def preview_walk(data: walking_routes.WalkRequest, user: Actor, db: DB) -> walking_routes.WalkRoute:
        actor = user.id
        db.rollback()
        if (known := walking_routes.cached(data.stops)) is not None:
            return known  # nothing is asked of the shared server, so nothing is counted
        operations.rate_limit(redis, "walking_route", actor, required=redis is not None)
        try:
            return walking_routes.cached_preview(data.stops)
        except ProviderUnavailable as exc:
            raise HTTPException(503, "A walking route is unavailable for these stops.") from exc

    @app.get("/api/v1/trips/{trip_id}/day-routes")
    def trip_day_routes(trip_id: str, day: date, user: Actor, db: DB) -> day_routes.DayRoutes:
        trip, _ = trips.trip_access(db, trip_id, user.id)
        provider = day_routes.configured()
        if provider is None:
            return day_routes.DayRoutes(available=False, message="Live travel times are not set up on this server yet.")
        zone = ZoneInfo(trips.stage_zones(trip.stages).get(day, trip.timezone))
        rows = db.execute(select(Activity, Place).join(Place, (Place.trip_id == Activity.trip_id) & (Place.id == Activity.place_id))
                          .where(Activity.trip_id == trip.id, Activity.day == day).order_by(Activity.position)).all()
        stops = []
        for activity, place in rows:
            if place.latitude is None or place.longitude is None:
                stops.append(None)
                continue
            start = unique_instant(day, activity.start_time, zone) if activity.start_time else None
            stops.append(day_routes.Stop(id=activity.id, latitude=place.latitude, longitude=place.longitude,
                                         departs=start + timedelta(minutes=activity.duration_minutes) if start else None))
        actor = user.id
        db.rollback()
        operations.rate_limit(redis, "day_routes", actor)
        legs = []
        try:
            # A stop without coordinates breaks the chain: route each mapped run on its own.
            run: list[day_routes.Stop] = []
            for stop in stops + [None]:
                if stop is not None:
                    run.append(stop)
                    continue
                if len(run) > 1:
                    legs += day_routes.day_routes(provider, run, day, zone, lambda key: provider_budget.reserve(engine, key))
                run = []
        except provider_budget.DailyLimitReached as exc:
            raise HTTPException(503, "Live travel times are paused until tomorrow (daily limit reached).") from exc
        except ProviderUnavailable as exc:
            if legs:
                return day_routes.DayRoutes(available=True, source=provider.name, legs=legs,
                                            message="Some travel times are unavailable right now.")
            raise HTTPException(503, "Travel times are temporarily unavailable. Try again in a moment.") from exc
        return day_routes.DayRoutes(available=True, source=provider.name, legs=legs)

    @app.post("/api/v1/trips/{trip_id}/places/search")
    def search_trip_places(trip_id: str, data: place_search.PlaceSearch, user: Actor, db: DB) -> place_search.SearchResult:
        trip, _ = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        destinations = trips.summary(db, trip, "viewer").destinations
        actor = user.id
        db.rollback()
        provider = place_search.configured()
        if provider is None:
            return place_search.SearchResult(available=False, message="Live place search is not set up on this server yet.")
        operations.rate_limit(redis, "place_search", actor)
        center = None
        if data.near is None and destinations:
            city = next(iter(city_index.search(destinations[0])), None)
            center = place_search.Point(latitude=city.latitude, longitude=city.longitude) if city else None
            if center is None:
                data = data.model_copy(update={"query": f"{data.query} in {destinations[0]}"[:160]})
        try:
            places = place_search.search(provider, data, center, lambda key: provider_budget.reserve(engine, key))
        except ProviderUnavailable as exc:
            raise HTTPException(503, "Place search is temporarily unavailable. Try again in a moment.") from exc
        return place_search.SearchResult(available=True, source=provider.name, places=places)

    @app.get("/api/v1/places/photo-info")
    def place_photo_info(place: Annotated[str, Query(min_length=1, max_length=300)], user: Actor, db: DB) -> place_search.PlacePhoto:
        saved = db.scalar(select(Place.id).join(TripMember, TripMember.trip_id == Place.trip_id)
                          .where(Place.provider_place_id == place, TripMember.user_id == user.id).limit(1))
        actor = user.id
        db.rollback()
        provider = place_search.configured()
        if provider is None or saved is None:
            raise HTTPException(404, "No photo is available for this place.")
        operations.rate_limit(redis, "place_photo", actor)
        try:
            found = place_search.place_photo(provider, place, lambda key: provider_budget.reserve(engine, key))
        except ProviderUnavailable as exc:
            raise HTTPException(503, "This photo is temporarily unavailable.") from exc
        if found is None:
            raise HTTPException(404, "No photo is available for this place.")
        return found

    @app.get("/api/v1/places/photo")
    def place_photo(name: Annotated[str, Query(min_length=10, max_length=1200)], user: Actor, db: DB,
                    width: Annotated[int, Query(ge=80, le=1600)] = 640):
        actor = user.id
        db.rollback()
        provider = place_search.configured()
        if provider is None:
            raise HTTPException(404, "Place photos are not available.")
        operations.rate_limit(redis, "place_photo", actor)
        try:
            url = place_search.photo(provider, name, width, lambda key: provider_budget.reserve(engine, key))
        except ProviderUnavailable as exc:
            raise HTTPException(503, "This photo is temporarily unavailable.") from exc
        return RedirectResponse(url, status_code=302, headers={"Cache-Control": "private, max-age=300"})

    @app.get("/api/v1/trips/{trip_id}/forecast")
    def trip_forecast(trip_id: str, day: date, user: Actor, db: DB) -> weather.Forecast | None:
        trip, role = trips.trip_access(db, trip_id, user.id)
        if not trip.start_date <= day <= trip.end_date:
            raise HTTPException(422, "Choose a day within the trip dates.")
        if trip.placeholder_dates:
            return None
        contact = os.getenv("TRIPWEAVE_MET_WEATHER_CONTACT", "")
        if not contact or not weather.supported_day(trips.summary(db, trip, role).destinations, trip.stages or [], day):
            return None
        return weather.forecast(redis, contact, day, trips.now().replace(tzinfo=UTC))

    @app.get("/api/v1/trips/{trip_id}/weather")
    def trip_weather(trip_id: str, user: Actor, db: DB) -> list[dict]:
        # Free and keyless, so no budget; days past MET's range or a failed lookup are just left out.
        trip, role = trips.trip_access(db, trip_id, user.id)
        return assistant.trip_weather(db, trip, role)

    @app.get("/api/v1/trips/{trip_id}/daylight")
    def trip_daylight(trip_id: str, user: Actor, db: DB) -> list[dict]:
        trip, role = trips.trip_access(db, trip_id, user.id)
        return assistant.trip_daylight(db, trip, role)

    @app.post("/api/v1/trips/{trip_id}/intercity/routes")
    def intercity_routes(trip_id: str, data: intercity.CityRoutesInput, user: Actor, db: DB) -> day_routes.DayRoutes:
        trip, role = trips.trip_access(db, trip_id, user.id)
        if not trip.start_date <= data.day <= trip.end_date:
            raise HTTPException(422, "Choose a departure within the trip dates.")
        provider = day_routes.configured()
        if provider is None:
            return day_routes.DayRoutes(available=False, message="Live route estimates are not set up on this server.")
        stops, zone = intercity.city_route_pair(data, trips.summary(db, trip, role).destinations)
        actor = user.id
        db.rollback()
        operations.rate_limit(redis, "day_routes", actor)
        try:
            legs = day_routes.day_routes(provider, stops, data.day, zone, lambda key: provider_budget.reserve(engine, key),
                                          compare_modes=True)
        except ProviderUnavailable as exc:
            raise HTTPException(503, "Route estimates are temporarily unavailable. Try again in a moment.") from exc
        return day_routes.DayRoutes(available=True, source=provider.name, legs=sorted(legs, key=lambda leg: leg.minutes),
                                    message=None if legs else "No road or public transit route was found for these cities.")

    @app.post("/api/v1/trips/{trip_id}/intercity/compare")
    def compare_intercity(trip_id: str, data: intercity.ReviewInput, user: Actor, db: DB) -> intercity.Review:
        trip, role = trips.trip_access(db, trip_id, user.id)
        cities = trips.summary(db, trip, role).destinations
        at = trips.now().replace(tzinfo=UTC)
        if not data.include_live_estimates:
            return intercity.compare(db, trip, role, cities, data, at.date())
        intercity.require_review(trip, cities, data.revision)
        provider = day_routes.configured()
        if provider is None:
            review = intercity.compare(db, trip, role, cities, data, at.date())
            review.live_message = "Google Maps estimates are unavailable. Showing your saved estimates."
            return review
        actor, start, leaves_on = user.id, trip.start_date, intercity.move_days(trip, cities)
        db.rollback()
        operations.rate_limit(redis, "day_routes", actor)
        try:
            result = intercity.research(provider, cities, start, data.mode, at,
                                        lambda key, units: provider_budget.reserve(engine, key, units), leaves_on)
        except provider_budget.DailyLimitReached as exc:
            raise HTTPException(503, "Live route estimates are paused until tomorrow. The daily limit was reached.") from exc
        except ProviderUnavailable as exc:
            raise HTTPException(503, "Live route estimates are temporarily unavailable.") from exc
        trip, role = trips.trip_access(db, trip_id, actor)
        review = intercity.compare(db, trip, role, cities, data, at.date(), result.estimates)
        review.live_message = result.message
        if result.estimates:
            review.research_id = intercity.store_research(trip_id, data.revision, actor, result)
        return review

    @app.post("/api/v1/trips/{trip_id}/intercity/apply")
    def apply_intercity(trip_id: str, data: intercity.ApplyOrder, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        cities = trips.summary(db, trip, role).destinations
        intercity.require_review(trip, cities, data.revision)
        live = intercity.load_research(trip_id, trip.revision, user.id, data.research_id) if data.research_id else []
        review = intercity.compare(db, trip, role, cities, data, trips.now().date(), live)
        if not review.can_apply:
            raise HTTPException(409, "Changing the city order requires a trip without saved stages, activities or commitments.")
        order = next((order for order in review.alternatives if order.id == data.order_id), None)
        if order is None:
            raise HTTPException(409, "The route changed or its evidence expired. Compare the options again.")
        trips.bump(db, trip, data.revision, user.id, "trip.intercity_order_applied")
        trips.replace_destinations(db, trip, order.cities)
        return finish(db, trip, role)

    def city_zone(trip: Trip):
        def zone_of(name: str) -> str:
            city = next(iter(city_index.search(name)), None)
            return city.timezone if city else trip.timezone
        return zone_of

    @app.post("/api/v1/trips/{trip_id}/intercity/transfer-plan")
    def plan_intercity_transfers(trip_id: str, data: intercity.TransferInput, user: Actor, db: DB) -> intercity.TransferPlan:
        trip, role = trips.trip_access(db, trip_id, user.id)
        return intercity.plan_transfers(db, trip, role, trips.summary(db, trip, role).destinations, data,
                                        trips.now().date(), city_zone(trip))

    @app.post("/api/v1/trips/{trip_id}/intercity/apply-transfers")
    def apply_intercity_transfers(trip_id: str, data: intercity.TransferInput, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        destinations = trips.summary(db, trip, role).destinations
        plan = intercity.plan_transfers(db, trip, role, destinations, data, trips.now().date(), city_zone(trip))
        if not plan.can_apply:
            raise HTTPException(409, plan.message or "These transfers cannot be planned right now.")
        if plan.changes_dates and not data.confirm_dates:
            raise HTTPException(409, "Confirm the new stage dates before they are saved.")
        trips.bump(db, trip, data.revision, user.id, "trip.intercity_transfers_planned")
        if plan.changes_dates:
            stages = trips.validate_stages([schemas.TripStage(destination=stage.destination, start_date=stage.start_date,
                                                              end_date=stage.end_date, timezone=stage.timezone)
                                            for stage in plan.stages], trip.start_date, trip.end_date, destinations)
            dumped = [stage.model_dump(mode="json") for stage in stages]
            trips.protect_activity_times(db, trip, trip.timezone, trips.stage_zones(dumped))
            trip.stages = dumped
        days = commitments.calendar(trip.start_date, trip.end_date, trip.timezone, trips.stage_zones(trip.stages))
        existing = len(commitments.rows(db, trip_id))
        fresh = [item for item in plan.transfers if not item.reserved]
        if existing + len(fresh) > 60:
            raise HTTPException(422, "Remove a commitment before adding more transfers.")
        for item in fresh:
            label = {"train": "Train", "flight": "Flight", "road": "Drive", "ferry": "Ferry", "other": "Transfer"}[item.mode]
            db.add(commitments.create(trip, commitments.CommitmentInput(
                revision=data.revision, kind="transfer", title=f"{label}: {item.origin} to {item.destination}",
                category=item.mode if item.mode != "other" else "other", departure_city=item.origin, arrival_city=item.destination,
                notes=f"Reserved from an estimate ({item.source}). Replace it with your booking.",
                start=commitments.Endpoint(day=item.day, time=item.depart, timezone=item.origin_zone),
                end=commitments.Endpoint(day=item.arrive_day, time=item.arrive, timezone=item.destination_zone)), days))
        return finish(db, trip, role)
