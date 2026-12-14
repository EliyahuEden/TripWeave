"""Journey drafts and turning a written trip request into a trip."""

import os
from uuid import NAMESPACE_URL, uuid5

from fastapi import FastAPI, HTTPException
from sqlalchemy import update

from .. import journey_drafts, operations, place_reference, planner_worker, planning_runs, prompt_model, schemas, starter, trip_prompt, trips
from .context import AppContext
from ..models import Trip, User
from ..planning_contracts import PlanningRequest
from ..provider_http import ProviderUnavailable


def register(app: FastAPI, ctx: AppContext) -> None:
    redis, worker_wake, DB, Actor = ctx.redis, ctx.worker_wake, ctx.DB, ctx.Actor

    @app.get("/api/v1/journey-drafts")
    def list_journey_drafts(user: Actor, db: DB) -> list[journey_drafts.DraftView]:
        return journey_drafts.list_drafts(db, user.id)

    @app.post("/api/v1/journey-drafts", status_code=201)
    def create_journey_draft(data: journey_drafts.NewDraft, user: Actor, db: DB) -> journey_drafts.DraftView:
        trip_id = str(uuid5(NAMESPACE_URL, f"tripweave/draft/{user.id}/{data.request_key}"))
        return journey_drafts.create(db, user.id, data, trip_id)

    @app.get("/api/v1/trips/{trip_id}/draft")
    def read_journey_draft(trip_id: str, user: Actor, db: DB) -> journey_drafts.DraftView:
        return journey_drafts.view(*trips.trip_access(db, trip_id, user.id, allow_draft=True))

    @app.put("/api/v1/trips/{trip_id}/draft")
    def write_journey_draft(trip_id: str, data: journey_drafts.DraftUpdate, user: Actor, db: DB) -> journey_drafts.DraftView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True, allow_draft=True)
        return journey_drafts.update_draft(db, trip, role, user.id, data)

    @app.post("/api/v1/trips/{trip_id}/draft/preview")
    def preview_journey_dates(trip_id: str, data: journey_drafts.Dates, user: Actor, db: DB) -> journey_drafts.CalendarPreview:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True, allow_draft=True)
        return journey_drafts.preview(trip, role, data)

    @app.post("/api/v1/trips/{trip_id}/draft/confirm")
    def confirm_journey_dates(trip_id: str, data: journey_drafts.Dates, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True, allow_draft=True)
        return journey_drafts.confirm(db, trip, role, user.id, data)

    @app.post("/api/v1/trip-briefs/interpret")
    def interpret_trip_brief(data: trip_prompt.PromptRequest) -> trip_prompt.PromptBrief:
        return trip_prompt.interpret(data)

    @app.get("/api/v1/trip-briefs/capabilities")
    def brief_capabilities(user: Actor) -> dict[str, bool]:
        return {"model_assistance": bool(user.email and redis is not None and
                                        os.getenv("TRIPWEAVE_RATE_LIMITS") == "1" and prompt_model.configured())}

    @app.post("/api/v1/trip-briefs/place-references")
    def research_place_references(data: place_reference.ReferenceSearch, user: Actor, db: DB) -> place_reference.SearchResult:
        actor_id = user.id
        db.rollback()
        operations.rate_limit(redis, "place_reference", actor_id, required=True)
        try:
            return place_reference.search(data.article, data.keywords, data.city_id, data.match_titles)
        except ProviderUnavailable as exc:
            raise HTTPException(503, "Place references are temporarily unavailable. You can enter a place manually.") from exc

    @app.post("/api/v1/trips/from-brief", status_code=202)
    def create_trip_from_brief(data: trip_prompt.CreateFromBrief, user: Actor, db: DB) -> schemas.TripView:
        if data.destination:
            name, timezone, _ = starter.DRAFT_CATALOGS[data.destination]
            names = [name]
        else:
            names = [city.name for city in data.destinations]
            timezone = data.destinations[0].timezone
        if data.brief.protect_arrival and data.start_date == data.end_date:
            raise HTTPException(422, "Leave at least one day available for visits.")
        trip_id = str(uuid5(NAMESPACE_URL, f"tripweave/brief/{user.id}/{data.request_key}"))
        # Serialize retries before attempting to create the trip and enqueue its first planning run.
        db.execute(update(User).where(User.id == user.id).values(email=User.email))
        existing = db.get(Trip, trip_id)
        if existing is not None:
            trip, role = trips.trip_access(db, trip_id, user.id, write=True)
            return trips.detail(db, trip, role)
        preferences = (data.preferences or schemas.TripPreferences()).model_copy(
            update={"pace": data.brief.pace, "interests": data.brief.interests},
        )
        spec = schemas.TripInput(name=data.name, destinations=names, timezone=timezone, preferences=preferences,
                                 start_date=data.start_date, end_date=data.end_date)
        trip = trips.create_trip(db, user.id, spec, trip_id=trip_id)
        trip.stages = [stage.model_dump(mode="json") for stage in data.itinerary_stages()]
        trip.starter_brief = data.brief.model_dump(mode="json")
        trip.placeholder_dates = data.placeholder_dates
        candidates = starter.trip_catalog(db, trip, data.brief)
        if candidates or data.brief.must_visit:
            starter.validate_brief(candidates, data.start_date, data.end_date, data.brief)
        if data.generate and (candidates or data.brief.must_visit):
            planning_runs.create(db, trip, user.id, PlanningRequest(prompt="Draft a trip from the confirmed brief",
                                 revision=trip.revision, request_key=data.request_key), kind="starter")
            worker_wake.set()
            planner_worker.notify(redis)
        else:
            db.commit()
        return trips.detail(db, trip, "owner")
