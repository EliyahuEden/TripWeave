"""The trip assistant: an OpenAI tool loop that searches real places and edits the itinerary.

One request is one turn. The model may call tools several times (search places, read the itinerary,
change it) and must finish with `reply`, a structured answer the planner renders as rich sections
and place cards. Every change goes through `itinerary_edits.apply`, which saves a checkpoint so the
traveller can keep the new version or return to the previous one.
"""

import json
import logging
import math
import os
import queue
import re
import threading
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from decimal import Decimal
from time import monotonic

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

# The assistant's parts live in assistant_*.py. Some names are imported here only so that callers and tests can keep
# using them as assistant.X.
from . import assistant_job, assistant_preview, change_review, day_routes, itinerary_edits, place_search, provider_budget, trips
from .assistant_fill import NO_FILL, PACE_WORDING, _add_hotel, _fill_holes, _fix_meals, _usable_for_hole
from .assistant_model import CALL_COST, ChatModel, MAX_REPLY_BYTES, OpenAIChat, Usage, configured
from .assistant_prompt import DAY_PERIODS, INSTRUCTIONS, TOOLS
from .assistant_update import _update_itinerary
from .model_intent import _estimate_cost
from .models import AssistantMessage, Trip, TripMember
from .provider_http import ProviderUnavailable
from .assistant_review import (
    DINNER,
    _clean_notes,
    _dishes,
    _drop_wrong_time_notes,
    _fresh,
    _is_meal_stop,
    _open_issues,
    _repeated_dishes,
)
from .assistant_tools import (
    _get_day_routes,
    _get_intercity_options,
    _get_itinerary,
    _outline_place,
    _requested_days,
    _search_places,
    outline_fit,
    trip_daylight,
    trip_weather,
)
from .assistant_turn import (
    DAY_TRIP_FROM_METERS,
    DAY_TRIP_METERS,
    FAR_FROM_CITY_METERS,
    RefCounter,
    StopContext,
    Turn,
    _city_point,
    _day_cities,
    _ref_from_card,
)

LOG = logging.getLogger(__name__)


MAX_ROUNDS = 14  # one search round and one save round per day, plus reading and replying
# A save that went through earns a few more rounds, up to this cap: a two-day request that retimes stops used to run
# out of rounds just before the second day and leave it empty. TURN_SECONDS still bounds the whole turn.
SAVE_GRACE_ROUNDS = 4
MAX_ROUNDS_WITH_SAVES = 24
TURN_SECONDS = 150.0
CALL_SECONDS = 60.0


STEP_LABELS = {"get_itinerary": "Reading your itinerary", "get_day_routes": "Checking travel times", "get_intercity_options": "Checking how to get between cities", "update_itinerary": "Updating your itinerary"}
KIND_LABELS = {"attraction": "sights", "museum": "museums", "park": "parks and viewpoints", "restaurant": "restaurants",
               "cafe": "cafés", "nightlife": "bars and nightlife", "shopping": "shops and markets", "hotel": "hotels"}


def _step_label(name: str, args: dict) -> str:
    if name == "search_places":
        query = " ".join(str(args.get("query", "")).split())
        if len(query) > 60:
            query = query[:60].rsplit(" ", 1)[0] + "…"
        return f"Searching {KIND_LABELS.get(args.get('kind'), 'places')}: {query}"
    return STEP_LABELS.get(name, "Thinking")


def _reply_refs(turn: Turn, refs: object) -> list[str]:
    if not isinstance(refs, list):
        return []
    allowed = turn.searched_refs if turn.context else turn.cards
    return list(dict.fromkeys(ref for ref in refs if isinstance(ref, str) and ref in allowed))[:12]


def _reply_blocks(turn: Turn, blocks: object) -> list[dict]:
    if not isinstance(blocks, list):
        return []
    by_period = {}
    for block in blocks:
        if isinstance(block, dict) and block.get("period") in DAY_PERIODS:
            period = block["period"]
            body = str(block.get("body") or "")[:1000]
            refs = _reply_refs(turn, block.get("place_refs"))
            if body.strip() or refs:
                by_period.setdefault(period, {"period": period, "body": body, "place_refs": refs})
    return [by_period[period] for period in DAY_PERIODS if period in by_period]


def _clean_reply(turn: Turn, args: dict) -> dict:
    sections = []
    used = set()
    raw_sections = args.get("sections")
    for section in raw_sections[:64] if isinstance(raw_sections, list) else []:
        if not isinstance(section, dict):
            continue
        blocks = _reply_blocks(turn, section.get("time_blocks"))
        block_refs = {ref for block in blocks for ref in block["place_refs"]}
        refs = [ref for ref in _reply_refs(turn, section.get("place_refs")) if ref not in block_refs]
        day = section.get("day")
        sections.append({"title": str(section.get("title", ""))[:120], "body": str(section.get("body", ""))[:1500],
                         "place_refs": refs, "time_blocks": blocks,
                         "day": day if type(day) is int and 1 <= day <= 60 else None})
        used.update(refs)
        used.update(block_refs)
    return {
        "text": str(args.get("text") or "")[:2000],
        "sections": sections,
        "suggestions": [str(item)[:120] for item in args.get("suggestions") or [] if str(item).strip()][:4],
        "places": {ref: card for ref, card in turn.cards.items() if ref in used},
    }




_active_trips: set[str] = set()
_save_locks: dict[str, threading.RLock] = {}
_save_locks_guard = threading.Lock()


def _save_lock(trip_id: str) -> threading.RLock:
    """Saves to one trip, one at a time. Days planned side by side only overlap in their model calls and searches, so each
    save still sees every stop already saved (repeats, hotels, meals and areas are checked against the whole trip)."""
    with _save_locks_guard:
        return _save_locks.setdefault(trip_id, threading.RLock())


def parallel_days() -> int:
    """How many days "Plan with AI" plans at once. More is faster but sends more requests to OpenAI and Google together."""
    try:
        return max(1, min(6, int(os.getenv("TRIPWEAVE_ASSISTANT_PARALLEL_DAYS", "3"))))
    except ValueError:
        return 3


def run_turn(engine: Engine, trip_id: str, actor_id: str, text: str, model: ChatModel,
             places: place_search.PlacesProvider | None, *, charge: Callable[[], None] | None = None,
             routes: day_routes.RoutesProvider | None = None, context: StopContext | None = None,
             request_key: str | None = None) -> Iterator[dict]:
    """One turn at a time per trip: two overlapping turns plan the same days twice and repeat places."""
    signature = assistant_job.fingerprint(actor_id, ["chat", text, context.model_dump() if context else None])
    prior = assistant_job.previous(engine, trip_id, request_key, signature)
    if prior:
        if prior.get("answer"):
            with Session(engine) as db:
                answer = db.get(AssistantMessage, prior["answer"])
                if answer:
                    yield {"type": "message", "message": view(answer), "replayed": True}
                    return
            prior = {"type": "error", "message": "The original answer is no longer available. Check your trip."}
        yield prior
        return
    if trip_id in _active_trips or not (owner := assistant_job.acquire(engine, trip_id, request_key, 300, signature)):
        yield {"type": "error", "message": "The assistant is still working on this trip. Wait for it to finish, then ask again."}
        return
    _active_trips.add(trip_id)
    try:
        yield from _run_turn(engine, trip_id, actor_id, text, model, places, charge=charge, routes=routes, context=context,
                             preview=True, owner=owner)
    finally:
        _active_trips.discard(trip_id)
        assistant_job.release(engine, trip_id, owner)


def plan_days(engine: Engine, trip_id: str, actor_id: str, requests: list[tuple[int, str]], model: ChatModel,
              places: place_search.PlacesProvider | None, *, charge: Callable[[], None] | None = None,
              routes: day_routes.RoutesProvider | None = None, workers: int | None = None,
              request_key: str | None = None) -> Iterator[dict]:
    """Plan several days side by side, each as its own turn, and stream their events tagged with the day.

    A trip that has an outline already knows each day's area and places, so its days no longer depend on each other and
    need not wait in line. Every turn reads the conversation as it was before the batch, so a day does not see its
    siblings' half-finished requests. Their saves interleave, so the usual undo (back to the version before) is off; each
    answer records the days it changed instead, and undo-day puts back just those. Ends with {"type": "done", "days": {day: ok}}."""
    signature = assistant_job.fingerprint(actor_id, ["batch", requests])
    if prior := assistant_job.previous(engine, trip_id, request_key, signature):
        yield prior
        return
    if trip_id in _active_trips or not (owner := assistant_job.acquire(engine, trip_id, request_key, 2100, signature)):
        yield {"type": "error", "message": "The assistant is still working on this trip. Wait for it to finish, then ask again."}
        return
    _active_trips.add(trip_id)
    events: queue.Queue = queue.Queue()
    stop = threading.Event()
    # One count per running day, plus one held by this generator until every day is handed out, so the trip cannot
    # unlock between two hand-outs.
    remaining = 1
    remaining_lock = threading.Lock()

    def finished() -> None:
        nonlocal remaining
        with remaining_lock:
            remaining -= 1
            last = remaining == 0
        if last:
            _active_trips.discard(trip_id)
            assistant_job.release(engine, trip_id, owner)

    try:
        before = trips.now()
        with Session(engine) as db:
            probe = Turn(engine, trip_id, actor_id, places, routes)
            probe.load_history(db, before)
            trip = db.get(Trip, trip_id)
            counter = RefCounter(probe.next_ref)
            counter.revision = trip.revision
            dates = itinerary_edits.trip_days(db, trip)
            free_dates = {d for d in dates if any(stage.get("kind") in ("rest", "travel") and
                          stage["start_date"] <= d.isoformat() <= stage["end_date"] for stage in trip.stages or [])}
            if assistant_preview.has_plan(db, trip_id):
                yield {"type": "error", "message": "This trip already has stops. Ask the assistant to review a change instead."}
                return
            if any(day < 1 or day > len(dates) for day, _ in requests):
                yield {"type": "error", "message": "Choose days within this trip."}
                return

        def work(day: int, text: str) -> None:
            assigned = dates[day - 1]
            outcome = {"status": "failed", "date": assigned.isoformat(), "reason": "Planning did not finish",
                       "revision": None, "stop_delta": 0}
            try:
                if assigned in free_dates:
                    outcome.update(status="free", reason="Rest or travel day")
                    return
                if stop.is_set():
                    return
                turn = _run_turn(engine, trip_id, actor_id, text, model, places, charge=charge, routes=routes,
                                 history_before=before, counter=counter, undoable=False, owner=owner,
                                 planned_day=assigned)
                for event in turn:
                    events.put(event | {"day": day})
                    if event["type"] == "message":
                        outcome = event["message"].content["day_outcome"]
                    if stop.is_set():
                        turn.close()
                        break
            except Exception:  # one day failing must not take the others down
                LOG.exception("Planning day %s of trip %s failed", day, trip_id)
                events.put({"type": "error", "day": day, "message": f"Day {day} could not be planned. Try it again on its own."})
            finally:
                events.put({"type": "day_done", "day": day, "ok": outcome["status"] in ("saved", "free"),
                            "outcome": outcome})
                finished()

        pool = ThreadPoolExecutor(max_workers=min(workers or parallel_days(), len(requests)), thread_name_prefix="plan-day")
        for day, text in requests:
            with remaining_lock:
                remaining += 1
            pool.submit(work, day, text)
        pool.shutdown(wait=False)
        results: dict[int, bool] = {}
        outcomes = {}
        while len(results) < len(requests):
            event = events.get()
            if event["type"] == "day_done":
                results[event["day"]] = event["ok"]
                outcomes[event["day"]] = event["outcome"]
            yield event
        summary = {"type": "done", "days": results, "outcomes": outcomes}
        if request_key:
            with Session(engine) as db:
                assistant_job.complete(db, trip_id, owner, summary)
                db.commit()
        yield summary
    finally:
        # A visitor who leaves stops the days not yet started; the trip unlocks when the running ones have stopped.
        stop.set()
        finished()


KEEP_RECENT_ITEMS = 8      # the latest rounds stay whole; older tool results are shrunk
SHRINK_ABOVE_CHARS = 1500
SEARCH_KEYS = ("ref", "name", "category", "rating", "reviews", "lat", "lng")


def _shrink_output(output: str) -> str:
    """An older tool result without what the model has already used: each model call resends them all, so a week of
    search results (hours, summaries, addresses) is most of the input tokens. Refs and names are what later rounds need."""
    try:
        data = json.loads(output)
    except ValueError:
        return output
    if not isinstance(data, dict):
        return output
    if isinstance(data.get("places"), list):
        return json.dumps({"places": [{key: place[key] for key in SEARCH_KEYS if key in place} for place in data["places"]
                                      if isinstance(place, dict)]}, ensure_ascii=False)
    if isinstance(data.get("days"), list) and "trip" in data:
        # The stops are stale by now (call get_itinerary again); what the outline planned for each day is not.
        days = [{key: day[key] for key in ("day", "date", "city", "sunset", "outline") if key in day}
                for day in data["days"] if isinstance(day, dict)]
        return json.dumps({"note": "Earlier itinerary read; stops omitted, call get_itinerary for the current ones.", "days": days},
                          ensure_ascii=False)
    return output


def _shrink_items(items: list[dict]) -> None:
    for index, item in enumerate(items[:-KEEP_RECENT_ITEMS]):
        output = item.get("output") if item.get("type") == "function_call_output" else None
        if isinstance(output, str) and len(output) > SHRINK_ABOVE_CHARS:
            items[index] = item | {"output": _shrink_output(output)}


def _snapshot(db, trip_id, day):
    return {key: stop for key, stop in change_review.snapshot(db, trip_id).items()
            if not day or stop["day"] == day.isoformat()}


def _outcome(turn, before, after, reply=""):
    delta = len(after) - len(before) if turn.applied_revision is not None else 0
    categories = {stop["category"] for stop in after.values()} - {"Stay"}
    status, reason = "saved", "Visits saved"
    if turn.applied_revision is None or before == after or not after:
        status, reason = ("failed", turn.refusal) if turn.refusal else ("unchanged", "No visits saved")
        if not turn.refusal and reply.rstrip().endswith("?"):
            status, reason = "waiting", "The planner needs an answer"
    elif not categories:
        status, reason = "partial", "Lodging only"
    elif (categories == {"Food"}
          and re.search(r"plenty to do|sights|attractions|full day|completely", turn.request_text, re.I)
          and not re.search(r"food tour|culinary|meals only|food only", turn.request_text, re.I)):
        status, reason = "partial", "Meals saved, other visits missing"
    return {"date": turn.assigned_date.isoformat(), "status": status, "reason": reason,
            "revision": turn.applied_revision, "stop_delta": delta}


def _run_turn(engine: Engine, trip_id: str, actor_id: str, text: str, model: ChatModel,
              places: place_search.PlacesProvider | None, *, charge: Callable[[], None] | None = None,
              routes: day_routes.RoutesProvider | None = None, context: StopContext | None = None,
              history_before: datetime | None = None, counter: RefCounter | None = None,
              undoable: bool = True, planned_day: date | None = None,
              preview: bool = False, owner: str | None = None) -> Iterator[dict]:
    """Yield progress events ({\"type\": \"step\"}) and finally {\"type\": \"message\"} or {\"type\": \"error\"}.

    With `preview`, a trip that already has stops is edited through a private copy (assistant_preview): a small change is
    copied onto the trip at the end, a major one waits for the traveller to apply it."""
    turn = Turn(engine, trip_id, actor_id, places, routes)
    turn.owner = owner
    turn.context = context
    turn.request_text = text
    turn.counter = counter
    turn.assigned_date = planned_day
    saving = _save_lock(trip_id)
    settles = charge is None  # a caller's own charge (tests, a parent run) settles its own way
    charge = charge or (lambda: provider_budget.reserve(engine, CALL_COST))
    with Session(engine, expire_on_commit=False) as db:
        history = turn.load_history(db, history_before)
        base = db.get(Trip, trip_id).revision
        turn.expected_revision = base
        before = _snapshot(db, trip_id, planned_day)
        work = _working_copy(db, trip_id, actor_id, base) if preview else None
        question = AssistantMessage(trip_id=trip_id, actor_id=actor_id, role="user", content={"text": text},
                                    created_at=trips.now())
        db.add(question)
        db.commit()
    if work:
        turn.trip_id = work["copy"]
        turn.aliases = {real: copy for copy, real in work["ids"].items()}
        if context:
            turn.context = context.model_copy(update={"activity_id": turn.aliases.get(context.activity_id, context.activity_id)})
    yield {"type": "user", "message": view(question)}
    yield {"type": "step", "label": "Understanding your request"}
    items = [*history, {"role": "user", "content": text}]
    deadline = monotonic() + TURN_SECONDS
    usage = Usage()
    final = None
    try:
        limit = MAX_ROUNDS
        for round_number in range(MAX_ROUNDS_WITH_SAVES):
            remaining = deadline - monotonic()
            if round_number >= limit or remaining < 5:
                break
            charge()
            _shrink_items(items)
            output, used = model.respond(INSTRUCTIONS, items, TOOLS, round_number == limit - 1,
                                         min(CALL_SECONDS, remaining))
            usage.input_tokens += used.input_tokens
            usage.output_tokens += used.output_tokens
            if settles:
                _settle_call(engine, used)
            items.extend(output)
            calls = [item for item in output if item.get("type") == "function_call"]
            if not calls:
                message = " ".join(part.get("text", "") for item in output if item.get("type") == "message"
                                   for part in item.get("content") or [] if isinstance(part, dict)).strip()
                if message:
                    final = {"text": message, "sections": [], "suggestions": []}
                    break
                continue
            for call in calls:
                try:
                    args = json.loads(call.get("arguments") or "{}")
                except ValueError:
                    args = {}
                name = call.get("name")
                if name == "reply":
                    open_issues = _open_issues(turn) if turn.reply_gate < 1 and round_number < limit - 2 else []
                    if open_issues:
                        # One more round for what is still wrong, so a saved day isn't left with a late hotel or an empty evening.
                        turn.reply_gate += 1
                        result = {"ok": False, "not_done": open_issues,
                                  "note": "Fix these now with one update_itinerary call (add, replace, retime or remove), then call "
                                          "reply again. If one truly cannot be fixed, reply anyway and say why."}
                    else:
                        final = args if isinstance(args, dict) else {}
                        result = {"ok": True}
                else:
                    yield {"type": "step", "label": _step_label(name, args)}
                    try:
                        result = {"get_itinerary": lambda _a: _get_itinerary(turn), "search_places": lambda a: _search_places(turn, a),
                                  "get_day_routes": lambda a: _get_day_routes(turn, a),
                                  "get_intercity_options": lambda a: _get_intercity_options(turn, a),
                                  "update_itinerary": lambda a: _saving(saving, _update_itinerary, turn, a)}.get(name, lambda _a: {"error": "Unknown tool."})(args)
                    except ProviderUnavailable:
                        result = {"error": "Place search is temporarily unavailable or its budget is used up."}
                    if name == "update_itinerary" and result.get("applied") and not work:
                        yield {"type": "itinerary", "revision": turn.applied_revision, "changes": result["changes"]}
                        limit = min(MAX_ROUNDS_WITH_SAVES, max(limit, round_number + 1 + SAVE_GRACE_ROUNDS))
                items.append({"type": "function_call_output", "call_id": call.get("call_id"),
                              "output": json.dumps(result, ensure_ascii=False)[:60000]})
            if final is not None:
                break
    except provider_budget.DailyLimitReached:
        if turn.applied_revision is None:
            _drop_copy(engine, work)
            yield {"type": "error", "message": "The AI assistant is paused until tomorrow (daily limit reached)."}
            return
    except ProviderUnavailable:
        if turn.applied_revision is None:
            _drop_copy(engine, work)
            yield {"type": "error", "message": "The assistant is unavailable right now. Try again in a moment."}
            return
    with saving:
        meals: list[str] = []
        try:
            meals = _fix_meals(turn)
            filled = meals + _fill_holes(turn) + _add_hotel(turn)
        except ProviderUnavailable:
            filled = meals
        _clean_notes(turn)
    if filled:
        turn.changes.extend(filled)
        if not work:
            yield {"type": "itinerary", "revision": turn.applied_revision, "changes": filled}
    if final is None:
        final = {"text": "I made the changes below." if turn.changes else
                 "I couldn't finish that request. Try asking for something more specific.", "sections": [], "suggestions": []}
    content = _clean_reply(turn, final) | {
        "changes": turn.changes, "warnings": turn.warnings, "generated_by": model.name,
        "visit_checks": [issue for day in sorted(turn.visit_checks) for issue in turn.visit_checks[day]],
        "step_free_check": turn.step_free,
        # Meals the server placed or moved after the model left them out: kept apart so an evaluation can tell who planned them.
        **({"server_meals": meals} if meals else {}),
        "sample_places_only": turn.sample_only,
        "usage": usage.model_dump() | {"estimated_usd": _estimate_cost(usage.input_tokens, usage.output_tokens)},
    }
    if context:
        content["stop_context"] = context.model_dump()
    held = False
    if work:
        with saving:
            held, outcome = _settle_copy(engine, turn, work, before, base, content)
        if outcome:
            yield outcome
    elif turn.applied_revision is not None:
        with Session(engine) as db:
            trip_dates = itinerary_edits.trip_days(db, db.get(Trip, trip_id))
            if found := change_review.review(before, _snapshot(db, trip_id, planned_day), trip_dates):
                content["review"] = found
    if planned_day:
        with Session(engine) as db:
            content["day_outcome"] = _outcome(turn, before, _snapshot(db, trip_id, planned_day), content["text"])
        if turn.applied_revision is not None:
            content["planned_days"] = [planned_day.isoformat()]
    with Session(engine, expire_on_commit=False) as db:
        if held and work.get("previous"):
            previous = db.get(AssistantMessage, work["previous"])
            if previous and previous.content["preview"]["status"] == "waiting":
                set_preview(previous, "refined")
                assistant_preview.drop(db, previous.content["preview"]["copy"])
                content["replaces"] = previous.id
            else:
                assistant_preview.drop(db, work["copy"])
                content = {"text": "The proposal changed. Review the latest itinerary.", "changes": []}
        answer = save_answer(db, trip_id, actor_id, content, turn.base_revision, turn.applied_revision, undoable=undoable)
        if owner and not planned_day:
            assistant_job.complete(db, trip_id, owner, {"answer": answer.id})
        db.commit()
    yield {"type": "message", "message": view(answer)}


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


class MessageView(BaseModel):
    id: str
    role: str
    content: dict
    state: str | None
    base_revision: int | None
    applied_revision: int | None
    created_at: str


def view(row: AssistantMessage) -> MessageView:
    content = {k: v for k, v in (row.content or {}).items() if k != "usage"}
    if "preview" in content:  # the copy's id and id map are the server's business
        content["preview"] = {"status": content["preview"].get("status"), "base_revision": content["preview"].get("base_revision")}
    return MessageView(id=row.id, role=row.role, content=content, state=row.state, base_revision=row.base_revision,
                       applied_revision=row.applied_revision, created_at=row.created_at.replace(tzinfo=UTC).isoformat())


def _settle_call(engine, used: "Usage") -> None:
    """Return what a model call's reservation did not cost. The reservation is a ceiling for the longest turn; a typical
    call costs a quarter of it, so without this the daily cap runs out about four times too early."""
    estimate = _estimate_cost(used.input_tokens, used.output_tokens)
    if estimate is None:
        return
    try:
        provider_budget.refund(engine, CALL_COST, provider_budget.configured_micros(CALL_COST) - math.ceil(Decimal(estimate) * 1_000_000))
    except Exception:  # a failed refund only leaves the budget stricter than it needs to be
        LOG.warning("Could not settle a model call's budget", exc_info=True)


def _saving(lock: threading.RLock, tool: Callable[[Turn, dict], dict], turn: Turn, args: dict) -> dict:
    with lock:
        return tool(turn, args)


def save_answer(db: Session, trip_id: str, actor_id: str, content: dict,
                before: int | None, after: int | None, *, undoable: bool = True) -> AssistantMessage:
    if after is not None:
        for row in db.scalars(select(AssistantMessage).where(AssistantMessage.trip_id == trip_id,
                                                             AssistantMessage.state == "applied")):
            row.state = "kept"
    answer = AssistantMessage(trip_id=trip_id, actor_id=actor_id, role="assistant", content=content,
                              base_revision=before, applied_revision=after,
                              state=None if after is None else "applied" if undoable else "kept", created_at=trips.now())
    db.add(answer)
    db.flush()
    return answer


def find_card(db: Session, trip_id: str, ref: str, message_id: str | None = None) -> dict | None:
    """The newest place card the assistant showed under `ref` in this trip's conversation."""
    query = select(AssistantMessage).where(AssistantMessage.trip_id == trip_id, AssistantMessage.role == "assistant")
    if message_id is not None:
        query = query.where(AssistantMessage.id == message_id)
    for row in db.scalars(query.order_by(AssistantMessage.created_at.desc(), AssistantMessage.id.desc())):
        card = (row.content or {}).get("places", {}).get(ref)
        if isinstance(card, dict):
            return card
    return None


def history(db: Session, trip_id: str) -> list[MessageView]:
    rows = db.scalars(select(AssistantMessage).where(AssistantMessage.trip_id == trip_id)
                      .order_by(AssistantMessage.created_at.desc(), AssistantMessage.id).limit(60))
    recent = list(rows)
    recent.extend(row for row in waiting_previews(db, trip_id) if row not in recent)
    return [view(row) for row in reversed(recent)]
