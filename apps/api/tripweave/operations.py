import os
from datetime import timedelta

from fastapi import HTTPException
from redis import Redis
from redis.exceptions import RedisError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import trips
from .account_links import fingerprint
from .models import AuditEvent, PlanningRun, ProviderDailyBudget, TripInvitation

LIMITS = {"signup": (40, 3600), "login": (100, 60), "mail": (40, 600), "complete": (60, 60), "guest": (150, 600),
          "brief": (60, 60), "place_reference": (30, 60), "walking_route": (1, 1),
          "place_search": (120, 60), "place_photo": (900, 60), "day_routes": (300, 60),
          "assistant": (60, 60)}


def rate_limit(redis: Redis | None, operation: str, email: str | None = None, *, required: bool = False):
    if not required and os.getenv("TRIPWEAVE_RATE_LIMITS") != "1":
        return
    if redis is None:
        raise HTTPException(503, "Account service is temporarily unavailable.")
    maximum, seconds = LIMITS[operation]
    keys = [(f"tripweave:auth:v1:{operation}", maximum, seconds)]
    if email is not None and operation in {"login", "mail"}:
        keys.append((f"tripweave:auth:v1:{operation}:{fingerprint(email.casefold())}", 8, 600))
    if email is not None and operation == "brief":
        keys.append((f"tripweave:auth:v1:brief:{fingerprint(email.casefold())}", 3, 60))
    if email is not None and operation == "place_reference":
        keys.append((f"tripweave:auth:v1:place-reference:{fingerprint(email)}", 6, 60))
    if email is not None and operation == "walking_route":
        keys.append((f"tripweave:routing:v1:{fingerprint(email)}", 8, 60))
    if email is not None and operation == "place_search":
        keys.append((f"tripweave:places:v1:search:{fingerprint(email)}", 20, 60))
    if email is not None and operation == "assistant":
        keys.append((f"tripweave:assistant:v1:{fingerprint(email)}", 6, 60))
    if email is not None and operation == "day_routes":
        keys.append((f"tripweave:routes:v1:day:{fingerprint(email)}", 30, 60))
    if email is not None and operation == "place_photo":
        keys.append((f"tripweave:places:v1:photo:{fingerprint(email)}", 150, 60))
    try:
        with redis.pipeline() as pipeline:
            for key, _, interval in keys:
                pipeline.incr(key)
                pipeline.expire(key, interval, nx=True)
            counters = pipeline.execute()[::2]
    except RedisError as exc:
        raise HTTPException(503, "Account service is temporarily unavailable.") from exc
    exceeded = [interval for count, (_, maximum, interval) in zip(counters, keys) if count > maximum]
    if exceeded:
        raise HTTPException(429, "Too many requests. Try again later.",
                            headers={"Retry-After": str(max(exceeded))})


def metrics(db: Session) -> str:
    now = trips.now()
    start = now - timedelta(days=1)
    reserved = db.scalar(select(ProviderDailyBudget.reserved_micros)
                         .where(ProviderDailyBudget.date == now.date())) or 0
    queued, oldest_queued = db.execute(select(func.count(), func.min(PlanningRun.created_at))
                                      .where(PlanningRun.state == "queued")).one()
    queue_age = max(0, int((now - oldest_queued).total_seconds())) if oldest_queued is not None else 0
    expired = db.scalar(select(func.count()).select_from(PlanningRun).where(
        PlanningRun.state == "running", PlanningRun.lease_until <= now,
    ))
    lines = [
        "# TYPE tripweave_planning_queued gauge",
        f"tripweave_planning_queued {queued}",
        "# TYPE tripweave_planning_oldest_queued_seconds gauge",
        f"tripweave_planning_oldest_queued_seconds {queue_age}",
        "# TYPE tripweave_planning_expired_leases gauge",
        f"tripweave_planning_expired_leases {expired}",
        "# TYPE tripweave_provider_reserved_usd_micros gauge",
        f"tripweave_provider_reserved_usd_micros {reserved}",
        "# TYPE tripweave_planning_runs_24h gauge",
    ]
    runs = db.execute(select(PlanningRun.state, func.count()).where(PlanningRun.created_at >= start)
                      .group_by(PlanningRun.state))
    lines.extend(f'tripweave_planning_runs_24h{{state="{state}"}} {count}' for state, count in runs)
    usage = db.execute(select(
        func.coalesce(func.sum(PlanningRun.output["model_usage"]["input_tokens"].as_integer()), 0),
        func.coalesce(func.sum(PlanningRun.output["model_usage"]["output_tokens"].as_integer()), 0),
    ).where(PlanningRun.created_at >= start)).one()
    lines.extend(["# TYPE tripweave_model_tokens_24h gauge",
                  f'tripweave_model_tokens_24h{{direction="input"}} {usage[0]}',
                  f'tripweave_model_tokens_24h{{direction="output"}} {usage[1]}'])
    accepted = db.scalar(select(func.count()).select_from(AuditEvent)
                         .where(AuditEvent.recorded_at >= start, AuditEvent.action == "proposal.applied"))
    invites = db.scalar(select(func.count()).select_from(TripInvitation).where(TripInvitation.used_at >= start))
    lines.extend(["# TYPE tripweave_proposals_applied_24h gauge", f"tripweave_proposals_applied_24h {accepted}",
                  "# TYPE tripweave_invites_accepted_24h gauge", f"tripweave_invites_accepted_24h {invites}"])
    return "\n".join(lines) + "\n"
