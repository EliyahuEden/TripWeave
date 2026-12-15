"""The AI trip assistant: chat, day planning, the trip outline and the places it finds."""

import json
import os
from datetime import date
from typing import Annotated

import anyio
from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select

from .. import assistant, assistant_preview, trip_changes, assistant_recovery, day_routes, itinerary_edits, itinerary_versions, operations, place_search, prompt_model, schemas, trip_outline, trip_prompt, trips
from .context import AppContext
from ..models import AssistantMessage


class AssistantStream(StreamingResponse):
    def __init__(self, events):
        self.events = events
        lines = (json.dumps(event, default=lambda value: value.model_dump(mode="json")) + "\n" for event in events)
        super().__init__(lines, media_type="application/x-ndjson",
                         headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            # On disconnect, release the job outside GC, which can run inside an unrelated write transaction.
            with anyio.CancelScope(shield=True):
                await anyio.to_thread.run_sync(self.events.close)


def register(app: FastAPI, ctx: AppContext) -> None:
    engine, redis, DB, Actor, finish = ctx.engine, ctx.redis, ctx.DB, ctx.Actor, ctx.finish

    class JobRequest(schemas.Payload):
        request_key: str | None = Field(default=None, min_length=1, max_length=80)

    class AssistantAsk(JobRequest):
        text: Annotated[str, Field(min_length=1, max_length=2000)]
        stop_context: assistant.StopContext | None = None
        day: Annotated[int, Field(ge=1, le=366)] | None = None  # only this day may change
        queued_days: Annotated[list[Annotated[int, Field(ge=1, le=366)]], Field(max_length=31)] = []

    class UnfinishedDay(BaseModel):
        date: str
        day: int
        status: str
        reason: str
        unmet: list[str]
        next: str | None

    class AssistantState(BaseModel):
        available: bool
        live_places: bool
        messages: list[assistant.MessageView]
        unfinished: list[UnfinishedDay] = []

    @app.get("/api/v1/assistant/capabilities")
    def assistant_capabilities() -> dict[str, bool]:
        return {"available": assistant.configured() is not None, "live_places": place_search.configured() is not None}

    @app.get("/api/v1/trips/{trip_id}/assistant")
    def assistant_state(trip_id: str, user: Actor, db: DB) -> AssistantState:
        trip, _role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        return AssistantState(available=assistant.configured() is not None,
                              live_places=place_search.configured() is not None,
                              messages=assistant.history(db, trip_id), unfinished=assistant_recovery.unfinished(db, trip))

    @app.post("/api/v1/trips/{trip_id}/assistant/unfinished/{day}/dismiss")
    def leave_day_as_it_is(trip_id: str, day: date, user: Actor, db: DB) -> dict[str, bool]:
        trip, _role = trips.trip_access(db, trip_id, user.id, write=True)
        if not assistant_recovery.dismiss(db, trip, day.isoformat()):
            raise HTTPException(404, "That day has nothing waiting.")
        db.commit()
        return {"dismissed": True}

    @app.post("/api/v1/trips/{trip_id}/assistant/messages")
    def ask_assistant(trip_id: str, data: AssistantAsk, user: Actor, db: DB):
        trips.trip_access(db, trip_id, user.id, write=True, allow_draft=True)
        if data.stop_context:
            target = trips.get_activity(db, trip_id, data.stop_context.activity_id)
            if data.stop_context.intent == "alternatives" and target.locked:
                raise HTTPException(422, "This stop is locked and cannot be replaced.")
        actor = user.id
        db.rollback()
        model = assistant.configured()
        if model is None:
            raise HTTPException(503, "The AI assistant is not set up on this server yet.")
        operations.rate_limit(redis, "assistant", actor)
        events = assistant.run_turn(engine, trip_id, actor, data.text.strip(), model, place_search.configured(),
                                  routes=day_routes.configured(), context=data.stop_context, request_key=data.request_key,
                                  day=data.day, queued_days=data.queued_days)

        return AssistantStream(events)

    class DayAsk(schemas.Payload):
        day: Annotated[int, Field(ge=1, le=366)]
        text: Annotated[str, Field(min_length=1, max_length=2000)]

    class PlanDays(JobRequest):
        days: Annotated[list[DayAsk], Field(min_length=1, max_length=31)]

    @app.post("/api/v1/trips/{trip_id}/assistant/plan-days")
    def plan_days(trip_id: str, data: PlanDays, user: Actor, db: DB):
        """Plan several days at once, one assistant turn each, side by side. Events carry their day."""
        trips.trip_access(db, trip_id, user.id, write=True, allow_draft=True)
        if len({ask.day for ask in data.days}) != len(data.days):
            raise HTTPException(422, "Each day can be asked for once.")
        actor = user.id
        db.rollback()
        model = assistant.configured()
        if model is None:
            raise HTTPException(503, "The AI assistant is not set up on this server yet.")
        operations.rate_limit(redis, "assistant", actor)
        events = assistant.plan_days(engine, trip_id, actor, [(ask.day, ask.text.strip()) for ask in data.days], model,
                                     place_search.configured(), routes=day_routes.configured(), request_key=data.request_key)

        return AssistantStream(events)

    @app.post("/api/v1/trips/{trip_id}/assistant/outline")
    def outline_trip(trip_id: str, user: Actor, db: DB):
        """Lay the trip out before its days are filled: one area and theme per day, from real popular places."""
        trips.trip_access(db, trip_id, user.id, write=True, allow_draft=True)
        actor = user.id
        db.rollback()
        model, places = assistant.configured(), place_search.configured()
        if model is None:
            raise HTTPException(503, "The AI assistant is not set up on this server yet.")
        if places is None:
            raise HTTPException(503, "Live place search is off, so the trip can't be outlined. Plan the days directly instead.")
        operations.rate_limit(redis, "assistant", actor)
        events = trip_outline.run(engine, trip_id, actor, model, places)

        return AssistantStream(events)

    @app.post("/api/v1/trips/{trip_id}/assistant/messages/{message_id}/undo")
    def undo_assistant_edit(trip_id: str, message_id: str, data: schemas.Revision, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        row = db.get(AssistantMessage, message_id)
        if row is None or row.trip_id != trip_id or row.base_revision is None:
            raise HTTPException(404, "This assistant change was not found.")
        if row.state != "applied" or row.applied_revision != trip.revision:
            raise HTTPException(409, "The trip changed after this edit. Use version history to go back.")
        itinerary_versions.restore(db, trip, row.base_revision, data.revision, user.id)
        row.state = "undone"
        return finish(db, trip, role)

    @app.post("/api/v1/trips/{trip_id}/assistant/messages/{message_id}/undo-day")
    def undo_planned_day(trip_id: str, message_id: str, data: schemas.Revision, user: Actor, db: DB) -> schemas.TripView:
        # A day planned side by side with others: put back just the days that answer changed, since the whole-trip
        # undo would take the sibling days with it.
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        row = db.get(AssistantMessage, message_id)
        planned = (row.content or {}).get("planned_days") if row and row.trip_id == trip_id else None
        if not planned or row.base_revision is None or row.applied_revision is None or row.state == "undone":
            raise HTTPException(404, "This planned day was not found.")
        itinerary_versions.restore_days(db, trip, row.base_revision, row.applied_revision,
                                        {date.fromisoformat(day) for day in planned}, data.revision, user.id)
        row.state = "undone"
        return finish(db, trip, role)

    class AddFoundPlace(schemas.Revision):
        day: date
        message_id: Annotated[str, Field(min_length=1, max_length=80)] | None = None

    @app.post("/api/v1/trips/{trip_id}/assistant/places/{ref}/add")
    def add_found_place(trip_id: str, ref: str, data: AddFoundPlace, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        card = assistant.find_card(db, trip_id, ref.upper(), data.message_id)
        if card is None:
            raise HTTPException(404, "This place is no longer in the conversation.")
        if trip.revision != data.revision:
            raise HTTPException(409, "Trip changed or is archived. The latest version will be loaded.")
        days = itinerary_edits.trip_days(db, trip)
        if data.day not in days:
            raise HTTPException(422, "Choose a day within the trip dates.")
        operation = {"action": "add", "day": days.index(data.day) + 1, "place_ref": "add", "activity_id": None,
                     "position": None, "start_time": None, "duration_minutes": None, "notes": None}
        try:
            itinerary_edits.apply(db, trip, user.id, [operation], {"add": assistant._ref_from_card(card)})
        except itinerary_edits.EditError as exc:
            raise HTTPException(422, str(exc)) from exc
        return finish(db, trip, role)

    class ReplaceFoundPlace(schemas.Revision):
        message_id: Annotated[str, Field(min_length=1, max_length=80)]

    @app.post("/api/v1/trips/{trip_id}/assistant/places/{ref}/replace")
    def replace_found_place(trip_id: str, ref: str, data: ReplaceFoundPlace, user: Actor, db: DB):
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        if trip.revision != data.revision:
            raise HTTPException(409, "Trip changed. Reload before replacing this stop.")
        answer = db.get(AssistantMessage, data.message_id)
        if answer is None or answer.trip_id != trip_id or answer.role != "assistant":
            raise HTTPException(404, "These recommendations were not found.")
        context = (answer.content or {}).get("stop_context") or {}
        card = assistant.find_card(db, trip_id, ref.upper(), data.message_id)
        if context.get("intent") != "alternatives" or card is None:
            raise HTTPException(422, "Find alternatives for the stop before replacing it.")
        checks: dict[str, list[str]] = {}
        before = trip.revision
        try:
            changes, warnings = itinerary_edits.apply(
                db, trip, user.id, [{"action": "replace", "activity_id": context["activity_id"], "place_ref": "selected"}],
                {"selected": assistant._ref_from_card(card)}, review=checks,
            )
        except itinerary_edits.EditError as exc:
            raise HTTPException(422, str(exc)) from exc
        updated = assistant.save_answer(db, trip.id, user.id, {
            "changes": changes, "warnings": warnings, "visit_checks": [issue for day in checks.values() for issue in day],
        }, before, trip.revision)
        return {"message": assistant.view(updated), "trip": finish(db, trip, role)}

    def _held(db, trip_id: str, message_id: str) -> tuple[AssistantMessage, dict]:
        row = db.get(AssistantMessage, message_id)
        held = (row.content or {}).get("preview") if row and row.trip_id == trip_id else None
        if not held or held.get("status") != "waiting":
            raise HTTPException(404, "This proposed change was not found. It may have been applied or replaced.")
        return row, held

    class ApplyChoice(schemas.Revision):
        days: list[date] | None = None  # apply only these days; the others stay as they are
        skip: list[str] | None = None  # stops of the proposal to leave out: a new stop is not added, a removal is not made

    def _chosen_days(row: AssistantMessage, wanted: list[date] | None) -> set[date] | None:
        """The days to apply, checked against the review: a stop that moves between two days needs both."""
        entries = ((row.content or {}).get("review") or {}).get("days") or []
        if wanted is None or {item["date"] for item in entries} <= {day.isoformat() for day in wanted}:
            return None  # everything: the ordinary apply
        chosen = {day.isoformat() for day in wanted}
        if not chosen or not chosen <= {item["date"] for item in entries}:
            raise HTTPException(422, "Choose days this proposal changes.")
        date_of = {item["day"]: item["date"] for item in entries}
        for item in entries:
            for move in item.get("moved") or []:
                ends = {date_of.get(move["from_day"]), date_of.get(move["to_day"])} - {None}
                if len(ends) == 2 and len(ends & chosen) == 1:
                    raise HTTPException(422, "A stop moves between days " + " and ".join(
                        str(number) for number in (move["from_day"], move["to_day"])) + ". Choose both days, or neither.")
        return {date.fromisoformat(day) for day in chosen}

    def _skipped_stops(row: AssistantMessage, wanted: list[str] | None) -> set[str] | None:
        """Only stops the review lists as added or removed can be left out of a proposal."""
        if not wanted:
            return None
        entries = ((row.content or {}).get("review") or {}).get("days") or []
        allowed = {item["id"] for entry in entries for kind in ("added", "removed") for item in entry.get(kind) or [] if item.get("id")}
        if not set(wanted) <= allowed:
            raise HTTPException(422, "Choose stops this proposal adds or removes.")
        return set(wanted)

    @app.post("/api/v1/trips/{trip_id}/assistant/messages/{message_id}/apply")
    def apply_assistant_preview(trip_id: str, message_id: str, data: ApplyChoice, user: Actor, db: DB):
        """Put a change that was held for review onto the trip, as one new version (undoable like any AI change).
        With `days`, only those days are applied and the rest of the proposal is dropped."""
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        row, held = _held(db, trip_id, message_id)
        if trip.revision != data.revision:
            raise HTTPException(409, "Trip changed. Reload and try again.")
        base = trip.revision
        days = _chosen_days(row, data.days)
        skip = _skipped_stops(row, data.skip)
        assistant_preview.apply(db, trip, held["copy"], held["ids"], held["base_revision"], user.id, days, skip)
        if days is not None:
            row.content = {**row.content, "applied_days": sorted(day.isoformat() for day in days)}
        if skip:
            row.content = {**row.content, "left_out": sorted(skip)}
        assistant_preview.drop(db, held["copy"])
        for other in db.scalars(select(AssistantMessage).where(AssistantMessage.trip_id == trip_id, AssistantMessage.state == "applied")):
            other.state = "kept"
        assistant.set_preview(row, "applied")
        row.state, row.base_revision, row.applied_revision = "applied", base, trip.revision
        view = finish(db, trip, role)
        return {"message": assistant.view(row), "trip": view}

    def _proposed(db, trip_id: str, message_id: str, change_id: str) -> tuple[AssistantMessage, dict]:
        row = db.get(AssistantMessage, message_id)
        changes = (row.content or {}).get("trip_changes") if row and row.trip_id == trip_id else None
        change = next((item for item in changes or [] if item["id"] == change_id), None)
        if change is None or change.get("status") != "pending":
            raise HTTPException(404, "This proposed change was not found. It may have been applied or dismissed.")
        return row, change

    def _mark(row: AssistantMessage, change_id: str, status: str) -> None:
        row.content = {**row.content, "trip_changes": [{**item, "status": status} if item["id"] == change_id else item
                                                       for item in row.content["trip_changes"]]}

    @app.post("/api/v1/trips/{trip_id}/assistant/messages/{message_id}/changes/{change_id}/apply")
    def apply_trip_change(trip_id: str, message_id: str, change_id: str, data: schemas.Revision, user: Actor, db: DB):
        """Make a trip-level change the assistant proposed, through the same checks as the screen that does it by hand."""
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        row, change = _proposed(db, trip_id, message_id, change_id)
        trip_changes.apply(db, trip, user, change["kind"], change["payload"], data.revision)
        _mark(row, change_id, "applied")
        view = finish(db, trip, role)
        return {"message": assistant.view(row), "trip": view}

    @app.post("/api/v1/trips/{trip_id}/assistant/messages/{message_id}/changes/{change_id}/dismiss")
    def dismiss_trip_change(trip_id: str, message_id: str, change_id: str, user: Actor, db: DB) -> assistant.MessageView:
        trips.trip_access(db, trip_id, user.id, write=True)
        row, _ = _proposed(db, trip_id, message_id, change_id)
        _mark(row, change_id, "dismissed")
        db.commit()
        return assistant.view(row)

    @app.post("/api/v1/trips/{trip_id}/assistant/messages/{message_id}/discard")
    def discard_assistant_preview(trip_id: str, message_id: str, user: Actor, db: DB) -> assistant.MessageView:
        """Keep the trip as it is: the proposed change is dropped and nothing on the trip changes."""
        trips.trip_access(db, trip_id, user.id, write=True)
        row, held = _held(db, trip_id, message_id)
        assistant_preview.drop(db, held["copy"])
        assistant.set_preview(row, "dropped")
        db.commit()
        return assistant.view(row)

    @app.post("/api/v1/trips/{trip_id}/assistant/messages/{message_id}/keep")
    def keep_assistant_edit(trip_id: str, message_id: str, user: Actor, db: DB) -> assistant.MessageView:
        trips.trip_access(db, trip_id, user.id, write=True, allow_draft=True)
        row = db.get(AssistantMessage, message_id)
        if row is None or row.trip_id != trip_id or row.state not in ("applied", "kept"):
            raise HTTPException(404, "This assistant change was not found.")
        row.state = "kept"
        db.commit()
        return assistant.view(row)

    @app.post("/api/v1/trip-briefs/model-interpret")
    def interpret_with_model(data: trip_prompt.AssistedPrompt, user: Actor, db: DB) -> trip_prompt.PromptBrief:
        if user.email is None:
            raise HTTPException(403, "Sign in with an email account to use model assistance.")
        provider = prompt_model.configured()
        local = trip_prompt.interpret(data)
        # Release the read transaction before acquiring a budget reservation on another connection.
        email = user.email
        db.rollback()
        if provider is None or redis is None or os.getenv("TRIPWEAVE_RATE_LIMITS") != "1":
            return local.model_copy(update={"interpretation": "local_fallback"})
        operations.rate_limit(redis, "brief", email)
        return prompt_model.enrich(engine, provider, data.prompt, local)
