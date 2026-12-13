"""Health, readiness and metrics."""

import os
import secrets

from alembic.migration import MigrationContext
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import PlainTextResponse
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from .. import operations
from .context import AppContext
from ..models import Trip


def register(app: FastAPI, ctx: AppContext) -> None:
    schema_heads, DB = ctx.schema_heads, ctx.DB

    @app.get("/healthz")
    def health():
        return {"status": "ok"}

    @app.get("/readyz")
    def readiness(db: DB):
        try:
            current = MigrationContext.configure(db.connection()).get_current_heads()
            if set(current) != schema_heads:
                raise HTTPException(503, "Database schema is incompatible with this release.")
            db.execute(select(Trip.id).limit(1))
        except SQLAlchemyError as exc:
            raise HTTPException(503, "Database unavailable.") from exc
        return {"status": "ready"}

    @app.get("/metrics", include_in_schema=False)
    def read_metrics(request: Request, db: DB):
        token = os.getenv("TRIPWEAVE_METRICS_TOKEN")
        supplied = request.headers.get("authorization", "")
        if not token or not secrets.compare_digest(supplied.encode(), f"Bearer {token}".encode()):
            raise HTTPException(404, "Metrics are unavailable.")
        return PlainTextResponse(operations.metrics(db), media_type="text/plain; version=0.0.4",
                                 headers={"Cache-Control": "no-store"})
