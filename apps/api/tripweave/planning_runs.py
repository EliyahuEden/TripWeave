import logging
from dataclasses import replace
from datetime import UTC, time, timedelta
from time import perf_counter
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import Engine, and_, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import evidence, model_intent, proposals, provider_budget, starter, travel_research, trips
from .feasibility import Fact, validate
from .intent import HELP, interpret, interpret_followup
from .models import PlanProposal, PlanningRun, Trip, TripDay, TripMember, User
from .planning_contracts import Continuation, PlanningIntent, PlanningOutput, PlanningRequest, PlanningRunView, ToolTrace
from .provider_http import ProviderUnavailable
from .starter_contracts import StarterBrief, StarterVariant

LOG = logging.getLogger("uvicorn.error")
ACTIVE = ("queued", "running")
MAX_ATTEMPTS = 3
LEASE = timedelta(seconds=30)
WORK_SECONDS = 20


class LeaseLost(Exception):
    pass


class WorkTimedOut(Exception):
    pass


def _research(plan, scoped, places, provider, budget, mark, charge):
    matched = {}
    started = perf_counter()
    unavailable = not places
    for place in places:
        try:
            timeout = charge("TRIPWEAVE_PLACE_CALL_MAX_MICROS")
            match = provider.lookup(place, timeout)
            if match is not None:
                matched[place.place_id] = (place, match)
        except ProviderUnavailable:
            unavailable = True
            break
    budget()
    mark("lookup_places", started, "unavailable" if unavailable or not matched else "ok",
         provider=provider.name, evidence_count=len(matched))

    started = perf_counter()
    pairs = {}
    unique_ids = {match.provider_id for _, match in matched.values()}
    if len(matched) > 1 and len(matched) == len(unique_ids):
        try:
            keys = tuple(matched)
            pairs = {(keys[origin], keys[dest]): minutes for (origin, dest), minutes in provider.routes(
                         tuple(match for _, match in matched.values()),
                         charge("TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS", len(matched) ** 2),
                     ).items()}
        except ProviderUnavailable:
            pass
    budget()
    mark("routing_evidence", started, "ok" if pairs else "unavailable", provider=provider.name,
         evidence_count=len(pairs))
    started = perf_counter()
    found_openings = set()
    for stop in scoped:
        matched_place = matched.get(stop.place_id)
        if matched_place is not None:
            place, match = matched_place
            zone = plan.zone_for(stop.day)
            if place.timezone != zone.key:
                continue
            fact = travel_research.opening_fact(match, stop.day, zone)
            if fact is not None:
                key = (stop.place_id, stop.day)
                found_openings.add(key)
                plan.openings.setdefault(key, fact)
    mark("opening_evidence", started, "ok" if found_openings else "unavailable",
         provider=provider.name, evidence_count=len(found_openings))
    by_day = {}
    for stop in scoped:
        by_day.setdefault(stop.day, set()).add(stop.place_id)
    for day, place_ids in by_day.items():
        for (first, second), minutes in pairs.items():
            if first in place_ids and second in place_ids:
                plan.travel.setdefault((first, second, day), Fact(minutes, "estimated", provider.name))



def create(db: Session, trip: Trip, actor_id: str, data: PlanningRequest, *, kind: str = "command") -> PlanningRun:
    # Serialize this account's admissions before checking its cross-trip allowance.
    db.execute(update(User).where(User.id == actor_id).values(email=User.email))
    key = str(data.request_key) if data.request_key else None
    parent_id = str(data.follow_up_to) if data.follow_up_to else None
    if key:
        existing = db.scalar(select(PlanningRun).where(
            PlanningRun.trip_id == trip.id, PlanningRun.actor_id == actor_id, PlanningRun.request_key == key,
        ))
        if existing is not None:
            previous_parent = (existing.continuation or {}).get("run_id")
            if (existing.base_revision, existing.prompt, existing.day, existing.research, existing.kind, previous_parent) != (
                data.revision, data.prompt, data.day, data.research, kind, parent_id
            ):
                raise HTTPException(409, "This request key was already used for a different run.")
            db.commit()
            return existing
    db.refresh(trip)
    if trip.archived or trip.revision != data.revision:
        raise HTTPException(409, "Trip changed or is archived. Reload before starting a run.")
    if kind == "starter":
        if not trip.starter_brief:
            raise HTTPException(422, "Save a planning brief before generating drafts.")
        brief = StarterBrief.model_validate(trip.starter_brief)
        starter.validate_brief(starter.trip_catalog(db, trip, brief), trip.start_date, trip.end_date, brief)
    if data.day is not None:
        trips.require_day(db, trip.id, data.day)
    continuation = None
    if parent_id:
        parent = get_owned(db, trip.id, actor_id, parent_id)
        intent = (parent.output or {}).get("intent")
        if kind != "command" or parent.kind != "command" or parent.state not in {"review", "complete"} or not intent:
            raise HTTPException(422, "Choose a completed planning request to continue.")
        if parent.base_revision != trip.revision:
            raise HTTPException(409, "The selected request belongs to an older trip version. Start a new planning request.")
        continuation = Continuation(run_id=parent.id, intent=PlanningIntent.model_validate(intent)).model_dump(mode="json")
    now = trips.now()
    recent = db.scalar(select(func.count()).select_from(PlanningRun).where(
        PlanningRun.actor_id == actor_id, PlanningRun.created_at > now - timedelta(minutes=10),
    ))
    if recent >= 12:
        raise HTTPException(429, "Planning limit reached. Wait a few minutes before starting another run.")
    row = PlanningRun(trip_id=trip.id, actor_id=actor_id, base_revision=trip.revision, prompt=data.prompt,
                      day=data.day, request_key=key, research=data.research, kind=kind,
                      state="queued", created_at=now, updated_at=now, continuation=continuation)
    db.add(row)
    try:
        db.commit()
    except IntegrityError as exc:
        raise HTTPException(409, "A planning run is already active for this trip.") from exc
    return row


def get_owned(db: Session, trip_id: str, actor_id: str, run_id: str) -> PlanningRun:
    row = db.scalar(select(PlanningRun).where(
        PlanningRun.id == run_id, PlanningRun.trip_id == trip_id, PlanningRun.actor_id == actor_id,
    ))
    if row is None:
        raise HTTPException(404, "Planning run not found.")
    return row


def view(db: Session, row: PlanningRun) -> PlanningRunView:
    proposal = db.get(PlanProposal, row.proposal_id) if row.proposal_id else None
    interpreter = "local-rules-v1"
    if row.output and any(step["tool"] == "model_dispatch" and step.get("provider")
                          for step in row.output.get("trace", ())):
        interpreter = "provider-tool-v2"
    elif row.output and row.output.get("model_usage"):
        interpreter = "openai-structured-v1"
    output = PlanningOutput.model_validate(row.output) if row.output else None
    if output and output.variants:
        variants = db.scalars(select(PlanProposal).where(
            PlanProposal.id.in_([variant.id for variant in output.variants]),
            PlanProposal.trip_id == row.trip_id, PlanProposal.actor_id == row.actor_id,
        ))
        indexed = {variant.id: variant for variant in variants}
        for variant in output.variants:
            stored = indexed.get(variant.id)
            if stored:
                variant.applied_revision = stored.applied_revision
                variant.reverted_revision = stored.reverted_revision
    return PlanningRunView(
        id=row.id, state=row.state, revision=row.base_revision, prompt=row.prompt, day=row.day,
        created_at=row.created_at.replace(tzinfo=UTC), updated_at=row.updated_at.replace(tzinfo=UTC),
        output=output, interpreter=interpreter, kind=row.kind, progress=row.progress or [],
        follow_up_to=(row.continuation or {}).get("run_id"),
        applied_revision=proposal.applied_revision if proposal else None,
        reverted_revision=proposal.reverted_revision if proposal else None,
    )


def history(db: Session, trip_id: str, actor_id: str, kind: str = "command") -> list[PlanningRunView]:
    rows = db.scalars(select(PlanningRun).where(PlanningRun.trip_id == trip_id, PlanningRun.actor_id == actor_id, PlanningRun.kind == kind)
                      .order_by(PlanningRun.created_at.desc(), PlanningRun.id.desc()).limit(12)).all()
    return [view(db, row) for row in rows]


def cancel(db: Session, row: PlanningRun) -> PlanningRunView:
    changed = db.execute(update(PlanningRun).where(PlanningRun.id == row.id, PlanningRun.state.in_(ACTIVE))
                         .values(state="cancelled", updated_at=trips.now(), claim_token=None, lease_until=None))
    if changed.rowcount != 1:
        raise HTTPException(409, "This run has already finished.")
    db.commit()
    db.refresh(row)
    return view(db, row)


def _waitable(now):
    return or_(PlanningRun.state == "queued", and_(
        PlanningRun.state == "running", PlanningRun.lease_until <= now,
    ))


def claim(engine: Engine) -> tuple[str, str] | None:
    now = trips.now()
    token = str(uuid4())
    with Session(engine) as db:
        db.execute(update(PlanningRun).where(_waitable(now), PlanningRun.attempts >= MAX_ATTEMPTS)
                   .values(state="failed", updated_at=now, lease_until=None, claim_token=None,
                           output={"message": "The worker could not finish this run. Try again."}))
        next_id = (select(PlanningRun.id).where(_waitable(now), PlanningRun.attempts < MAX_ATTEMPTS)
                   .order_by(PlanningRun.created_at, PlanningRun.id).limit(1).scalar_subquery())
        row_id = db.scalar(update(PlanningRun)
                           .where(PlanningRun.id == next_id, _waitable(now), PlanningRun.attempts < MAX_ATTEMPTS)
                           .values(state="running", attempts=PlanningRun.attempts + 1, claim_token=token,
                                   lease_until=now + LEASE, updated_at=now)
                           .returning(PlanningRun.id))
        db.commit()
    return (row_id, token) if row_id is not None else None


def _leased(run_id: str, token: str):
    return (PlanningRun.id == run_id, PlanningRun.state == "running", PlanningRun.claim_token == token,
            PlanningRun.lease_until > trips.now())


def _finish(db: Session, run: PlanningRun, token: str, state: str, output: PlanningOutput,
            proposal: PlanProposal | None = None, variants: tuple[PlanProposal, ...] = ()):
    started = perf_counter()
    if proposal is not None:
        db.add(proposal)
        db.flush()
        output.proposal.id = proposal.id
    db.add_all(variants)
    if run.research and output.proposal is not None:
        output.trace.append(ToolTrace(tool="stage_proposal", elapsed_ms=round((perf_counter() - started) * 1000),
                                      outcome="proposal_ready" if proposal else "unavailable"))
    guards = []
    if state in {"review", "complete", "needs_input"}:
        guards = [
            select(Trip.id).where(Trip.id == run.trip_id, Trip.revision == run.base_revision, Trip.archived.is_(False)).exists(),
            select(TripMember.trip_id).where(TripMember.trip_id == run.trip_id, TripMember.user_id == run.actor_id,
                                          TripMember.role.in_(("owner", "editor"))).exists(),
        ]
    changed = db.execute(update(PlanningRun).where(*_leased(run.id, token), *guards).values(
        state=state, output=output.model_dump(mode="json"), updated_at=trips.now(), lease_until=None,
        claim_token=None, proposal_id=proposal.id if proposal else None,
    ))
    if changed.rowcount == 1:
        db.commit()
        LOG.info("planner id=%s state=%s tools=%d", run.id, state, len(output.trace))
        return
    run_id = run.id
    db.rollback()
    if guards:
        db.execute(update(PlanningRun).where(*_leased(run_id, token)).values(
            state="stale", updated_at=trips.now(), lease_until=None, claim_token=None,
            output={"message": "The trip changed before the run could finish. Start a new run."},
        ))
        db.commit()


def execute(engine: Engine, run_id: str, token: str):
    trace: list[ToolTrace] = []

    def mark(tool, start, outcome="ok", **metadata):
        trace.append(ToolTrace(tool=tool, outcome=outcome, elapsed_ms=round((perf_counter() - start) * 1000),
                               **metadata))

    with Session(engine, expire_on_commit=False) as db:
        run = db.scalar(select(PlanningRun).where(*_leased(run_id, token)))
        if run is None:
            return
        deadline = perf_counter() + min(WORK_SECONDS, (run.lease_until - trips.now()).total_seconds() - 2)

        def budget(max_timeout=2.5):
            with Session(engine) as guard:
                if guard.scalar(select(PlanningRun.id).where(*_leased(run_id, token))) is None:
                    raise LeaseLost()
                access = guard.scalar(select(Trip.id).join(TripMember).where(
                    Trip.id == run.trip_id, Trip.revision == run.base_revision, Trip.archived.is_(False),
                    TripMember.user_id == run.actor_id, TripMember.role.in_(("owner", "editor")),
                ))
                if access is None:
                    raise HTTPException(409, "Trip access or revision changed.")
            remaining = deadline - perf_counter()
            if remaining < 0.1:
                raise WorkTimedOut()
            return min(max_timeout, remaining)

        def charge(key, units=1, max_timeout=2.5):
            budget()
            with provider_budget.on_account(run.actor_id):
                provider_budget.reserve(engine, key, units)
            return budget(max_timeout)

        try:
            trip, _ = trips.trip_access(db, run.trip_id, run.actor_id, write=True)
            if trip.revision != run.base_revision or trip.archived:
                _finish(db, run, token, "stale", PlanningOutput(message="The trip changed. Start a new run."))
                return
            if run.kind == "starter":
                _run_starter(db, trip, run, token, budget)
                return
            started = perf_counter()
            days = tuple(db.scalars(select(TripDay.date).where(TripDay.trip_id == trip.id).order_by(TripDay.date)))
            if run.continuation:
                prior = Continuation.model_validate(run.continuation).intent
                mark("load_run_context", started)
                started = perf_counter()
                parsed = interpret_followup(run.prompt, days, run.day, prior)
            else:
                parsed = interpret(run.prompt, days, run.day)
            model_usage = None
            mark("interpret_request", started, "ok" if parsed.intent else "needs_input")
            if parsed.intent is None and parsed.message == HELP and run.research and run.attempts == 1:
                provider = model_intent.configured()
                if provider is None:
                    mark("model_dispatch", perf_counter(), "unavailable", policy_version=model_intent.PROMPT_VERSION)
                else:
                    db.commit()
                    started = perf_counter()
                    try:
                        timeout = charge("TRIPWEAVE_MODEL_CALL_MAX_MICROS", max_timeout=model_intent.MODEL_TIMEOUT_SECONDS)
                        parsed, model_usage = provider.interpret(run.prompt, days, run.day, timeout)
                    except ProviderUnavailable:
                        pass
                    mark("model_dispatch", started, "ok" if parsed.intent else (
                        "needs_input" if model_usage else "unavailable"), provider=provider.name,
                         policy_version=model_intent.PROMPT_VERSION)
                    budget()
            if parsed.intent is None:
                _finish(db, run, token, "needs_input", PlanningOutput(message=parsed.message, trace=trace, model_usage=model_usage))
                return

            intent = parsed.intent
            started = perf_counter()
            plan = evidence.snapshot(db, trip)
            mark("load_trip_evidence", started)
            if intent.action == "focus" and intent.focus:
                started = perf_counter()
                candidate = proposals.focus_day(db, trip, run.actor_id, plan, intent.focus)
                mark("focus_day", started, "proposal_ready" if candidate else "unavailable")
                message = ("Matching flexible visits would appear earlier. Fixed and timed visits keep their slots." if candidate else
                           "There’s no safe reordering for those interests. Find nearby places to review more options for this day.")
                budget()
                _finish(db, run, token, "review" if candidate else "complete", PlanningOutput(
                    intent=intent, proposal=candidate.view if candidate else None, message=message, trace=trace,
                ), candidate.proposal if candidate else None)
                return
            if intent.action == "move" and intent.move and intent.day:
                started = perf_counter()
                visit = proposals.named_visit(db, plan, trip.id, intent.move.name)
                candidate = None
                if visit:
                    starts = (time(9), time(9, 30), time(10), time(10, 30), time(11), time(11, 30)) if intent.move.morning else (
                        intent.move.start if intent.move.start is not None else visit.start,
                    )
                    for start in starts:
                        budget()
                        candidate = proposals.move_visit(db, trip, run.actor_id, plan, visit, intent.day, start, intent.move.focus)
                        if candidate:
                            break
                mark("move_visit", started, "proposal_ready" if candidate else "needs_input")
                message = None if candidate else ("Use the exact name of one saved visit." if visit is None else
                                                   "That visit cannot move to the selected slot. Check locked stops or choose another day or time.")
                if candidate and intent.move.focus:
                    rows_by_id = {stop.id: stop for stop in plan.stops}
                    changed_focus = any(rows_by_id[change.activity_id].day == intent.move.focus.day and change.activity_id != visit.id
                                        for change in candidate.view.changes)
                    if not changed_focus:
                        message = "The visit move is ready. The other day’s saved order stays the same. Use Find nearby places to add more options."
                _finish(db, run, token, "review" if candidate else "needs_input", PlanningOutput(
                    intent=intent, proposal=candidate.view if candidate else None, message=message,
                    trace=trace, model_usage=model_usage), candidate.proposal if candidate else None)
                return
            scoped = tuple(stop for stop in plan.stops if intent.day is None or stop.day == intent.day)
            researched = None
            if run.research:
                started = perf_counter()
                provider = travel_research.configured() if run.attempts == 1 else None
                if provider is None:
                    mark("lookup_places", started, "unavailable")
                else:
                    places = plan.public_places(db, trip.id, intent.day)
                    db.commit()
                    researched = replace(plan, openings=plan.openings.copy(), travel=plan.travel.copy())
                    _research(researched, scoped, places, provider, budget, mark, charge)
            budget()
            started = perf_counter()
            if intent.action == "check":
                checked = researched or plan
                options = checked.options()
                options["locks"] = tuple(lock for lock in plan.locks if intent.day is None or lock.day == intent.day)
                result = validate(scoped, plan.zone, **options)
                mark("check_schedule", started)
                budget()
                review = evidence.review(plan, checked, scoped) if run.research and intent.day is not None else None
                _finish(db, run, token, "complete", PlanningOutput(
                    intent=intent, check=result, evidence_review=review, trace=trace, model_usage=model_usage,
                ))
                return

            draft = proposals.draft(
                db, trip, run.actor_id, intent.day if intent.action == "route" else None,
                repair_day=intent.day if intent.action == "repair" else None, plan=plan,
                build_pace=(intent.pace or "standard") if intent.action == "build" else None,
                build_day=intent.day if intent.action == "build" else None,
            )
            view_result, row = draft.view, draft.proposal
            tool = {"route": "compare_route", "repair": "repair_schedule", "build": "build_schedule"}[intent.action]
            mark(tool, started,
                 "proposal_ready" if row else "unavailable")
            research_result = None
            if researched is not None:
                started = perf_counter()
                research_result = validate(draft.candidate, researched.zone, **researched.options())
                mark("research_validation", started)
            message = None
            if row is None and view_result.result.status == "infeasible":
                message = "There are hard conflicts to resolve before a proposal can be applied."
            budget()
            _finish(db, run, token, "review" if row else "complete",
                    PlanningOutput(intent=intent, proposal=view_result, check=research_result, message=message,
                                   trace=trace, model_usage=model_usage), row)
        except LeaseLost:
            return
        except WorkTimedOut:
            db.rollback()
            _finish(db, run, token, "failed", PlanningOutput(
                message="The planning run reached its time limit. Try a narrower request.", trace=trace))
        except HTTPException as exc:
            db.rollback()
            if exc.status_code in (403, 404, 409):
                _finish(db, run, token, "stale", PlanningOutput(
                    message="The trip or your access changed. Start a new run if you still have access.", trace=trace))
            else:
                _finish(db, run, token, "failed", PlanningOutput(message="Planning could not finish. Try again.", trace=trace))
        except Exception as exc:
            db.rollback()
            LOG.error("planner id=%s error=%s", run_id, type(exc).__name__)
            _finish(db, run, token, "failed", PlanningOutput(message="Planning could not finish. Try again.", trace=trace))


def _run_starter(db: Session, trip: Trip, run: PlanningRun, token: str, budget):
    stages = []

    def publish(stage):
        budget()
        stages.append(stage)
        changed = db.execute(update(PlanningRun).where(*_leased(run.id, token)).values(
            progress=list(stages), updated_at=trips.now(),
        ))
        if changed.rowcount != 1:
            raise LeaseLost()
        db.commit()

    publish("read_brief")
    brief = StarterBrief.model_validate(trip.starter_brief)
    publish("find_sample_places")
    places = starter.trip_catalog(db, trip, brief)
    if not places or set(brief.must_visit) - places.keys():
        _finish(db, run, token, "needs_input", PlanningOutput(message="Confirm the destination and must-visit places again."))
        return
    plan = evidence.snapshot(db, trip)
    present = starter.saved_names(db, trip, places)
    publish("build_drafts")
    candidates = [(pace, starter.draft(plan, trip, brief, pace, present, places))
                  for pace in dict.fromkeys((brief.pace, "balanced", "relaxed", "active"))]
    publish("validate_drafts")
    variants = []
    rows = []
    seen = set()
    reasons = []
    for pace, (visits, missing) in candidates:
        result = starter.validate_draft(plan, visits)
        if missing:
            reasons.append("These must-visit places did not fit: " + ", ".join(missing) + ".")
            continue
        if result.status == "infeasible":
            reasons.append("Resolve hard conflicts in the saved itinerary before adding visits.")
            continue
        if not visits:
            reasons.append("There are no new visits that fit their destination dates and daily limits.")
            continue
        signature = tuple((visit.catalog_id, visit.day) for visit in visits)
        if signature in seen:
            continue
        seen.add(signature)
        proposal_id = str(uuid4())
        variants.append(StarterVariant(id=proposal_id, pace=pace, visits=visits, result=result))
        rows.append(PlanProposal(
            id=proposal_id, trip_id=trip.id, actor_id=run.actor_id, base_revision=trip.revision,
            recorded_at=trips.now(), changes=[], starter={
                "pace": pace, "visits": [visit.model_dump(mode="json") for visit in visits],
            },
        ))
    budget()
    if variants:
        _finish(db, run, token, "review", PlanningOutput(variants=variants), variants=tuple(rows))
    else:
        _finish(db, run, token, "needs_input", PlanningOutput(message=reasons[0]))


def run_once(engine: Engine) -> bool:
    lease = claim(engine)
    if lease is None:
        return False
    execute(engine, *lease)
    return True
