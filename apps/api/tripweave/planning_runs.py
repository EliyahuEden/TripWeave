import logging
from datetime import UTC, timedelta
from time import perf_counter
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import Engine, and_, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import evidence, proposals, trips
from .feasibility import validate
from .intent import interpret
from .models import PlanProposal, PlanningRun, Trip, TripDay, TripMember
from .planning_contracts import PlanningOutput, PlanningRequest, PlanningRunView, ToolTrace

LOG = logging.getLogger("uvicorn.error")
ACTIVE = ("queued", "running")
MAX_ATTEMPTS = 3
LEASE = timedelta(seconds=30)


def create(db: Session, trip: Trip, actor_id: str, data: PlanningRequest) -> PlanningRun:
    if trip.archived or trip.revision != data.revision:
        raise HTTPException(409, "Trip changed or is archived. Reload before starting a run.")
    if data.day is not None:
        trips.require_day(db, trip.id, data.day)
    now = trips.now()
    recent = db.scalar(select(func.count()).select_from(PlanningRun).where(
        PlanningRun.actor_id == actor_id, PlanningRun.created_at > now - timedelta(minutes=10),
    ))
    if recent >= 12:
        raise HTTPException(429, "Planning limit reached. Wait a few minutes before starting another run.")
    row = PlanningRun(trip_id=trip.id, actor_id=actor_id, base_revision=trip.revision, prompt=data.prompt,
                      day=data.day, state="queued", created_at=now, updated_at=now)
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
    return PlanningRunView(
        id=row.id, state=row.state, revision=row.base_revision, prompt=row.prompt, day=row.day,
        created_at=row.created_at.replace(tzinfo=UTC), updated_at=row.updated_at.replace(tzinfo=UTC),
        output=row.output, applied_revision=proposal.applied_revision if proposal else None,
    )


def history(db: Session, trip_id: str, actor_id: str) -> list[PlanningRunView]:
    rows = db.scalars(select(PlanningRun).where(PlanningRun.trip_id == trip_id, PlanningRun.actor_id == actor_id)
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
            proposal: PlanProposal | None = None):
    if proposal is not None:
        db.add(proposal)
        db.flush()
        output.proposal.id = proposal.id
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

    def mark(tool, start, outcome="ok"):
        trace.append(ToolTrace(tool=tool, outcome=outcome, elapsed_ms=round((perf_counter() - start) * 1000)))

    with Session(engine, expire_on_commit=False) as db:
        run = db.scalar(select(PlanningRun).where(*_leased(run_id, token)))
        if run is None:
            return
        try:
            trip, _ = trips.trip_access(db, run.trip_id, run.actor_id, write=True)
            if trip.revision != run.base_revision or trip.archived:
                _finish(db, run, token, "stale", PlanningOutput(message="The trip changed. Start a new run."))
                return
            started = perf_counter()
            days = tuple(db.scalars(select(TripDay.date).where(TripDay.trip_id == trip.id).order_by(TripDay.date)))
            parsed = interpret(run.prompt, days, run.day)
            mark("interpret_request", started, "ok" if parsed.intent else "needs_input")
            if parsed.intent is None:
                _finish(db, run, token, "needs_input", PlanningOutput(message=parsed.message, trace=trace))
                return

            intent = parsed.intent
            started = perf_counter()
            plan = evidence.snapshot(db, trip)
            mark("load_trip_evidence", started)
            started = perf_counter()
            if intent.action == "check":
                scoped = tuple(stop for stop in plan.stops if intent.day is None or stop.day == intent.day)
                options = plan.options()
                options["locks"] = tuple(lock for lock in plan.locks if intent.day is None or lock.day == intent.day)
                result = validate(scoped, plan.zone, **options)
                mark("check_schedule", started)
                _finish(db, run, token, "complete", PlanningOutput(intent=intent, check=result, trace=trace))
                return

            view_result, row = proposals.draft(
                db, trip, run.actor_id, intent.day if intent.action == "route" else None,
                repair_day=intent.day if intent.action == "repair" else None, plan=plan,
            )
            mark("compare_route" if intent.action == "route" else "repair_schedule", started,
                 "proposal_ready" if row else "unavailable")
            message = None
            if row is None and view_result.result.status == "infeasible":
                message = "There are hard conflicts to resolve before a proposal can be applied."
            _finish(db, run, token, "review" if row else "complete",
                    PlanningOutput(intent=intent, proposal=view_result, message=message, trace=trace), row)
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


def run_once(engine: Engine) -> bool:
    lease = claim(engine)
    if lease is None:
        return False
    execute(engine, *lease)
    return True
