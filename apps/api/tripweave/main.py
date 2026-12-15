import logging
import os
import secrets
from contextlib import asynccontextmanager
from threading import Event, Thread
from time import perf_counter
from typing import Annotated
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import delete
from sqlalchemy.orm import Session

from . import account_links, city_index, local_env, operations, planner_worker, provider_budget, routes, schemas, trips
from .database import database_url, expected_schema_heads, make_engine
from .models import LoginSession, Trip, User
from .routes.context import COOKIE, SESSION_LENGTH, AppContext, passwords, token_digest

__all__ = ["COOKIE", "SESSION_LENGTH", "create_app", "passwords", "token_digest"]

log = logging.getLogger("uvicorn.error")


def create_app(url: str | None = None, *, embedded_planner: bool | None = None,
               require_verified: bool | None = None, send_account_mail=None) -> FastAPI:
    engine = make_engine(url or database_url())
    schema_heads = expected_schema_heads()
    secure = os.getenv("TRIPWEAVE_SECURE_COOKIE", "0") == "1"
    require_verified = require_verified if require_verified is not None else os.getenv("TRIPWEAVE_REQUIRE_VERIFIED_EMAIL") == "1"
    mail = send_account_mail or account_links.mailer()
    if require_verified and mail is None:
        raise RuntimeError("Verified email requires configured account mail delivery.")
    allowed_origins = set(os.getenv(
        "TRIPWEAVE_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
    ).split(","))
    if embedded_planner is None:
        embedded_planner = os.getenv("TRIPWEAVE_PLANNER_MODE", "embedded") == "embedded"
    production = os.getenv("TRIPWEAVE_DEPLOYMENT") == "production"
    if production:
        https_origins = all(
            (parts := urlsplit(origin)).scheme == "https" and parts.hostname and not
            (parts.username or parts.password or parts.path or parts.query or parts.fragment)
            for origin in allowed_origins
        )
        if os.getenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS") and not os.getenv(provider_budget.ACCOUNT_MAX):
            raise RuntimeError(f"Production with paid providers requires {provider_budget.ACCOUNT_MAX}, so one account cannot use the whole day.")
        if not (secure and require_verified and https_origins and not embedded_planner
                and os.getenv("TRIPWEAVE_RATE_LIMITS") == "1" and os.getenv("REDIS_URL")):
            raise RuntimeError("Production requires secure cookies, verified email, HTTPS origins, Redis rate limits and an external planner.")
    cookie = "__Host-tripweave_session" if production else COOKIE
    # Only a request carrying this secret may say which visitor it is for, so a direct caller cannot pick its own.
    gateway_secret = os.getenv("TRIPWEAVE_GATEWAY_SECRET", "")
    worker_wake = Event()
    redis = planner_worker.connect_signal()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        city_index.warm_up()
        stop = Event()
        worker = Thread(target=planner_worker.serve, args=(engine, stop, worker_wake), daemon=True)
        if embedded_planner:
            worker.start()
        try:
            yield
        finally:
            if embedded_planner:
                stop.set()
                worker_wake.set()
                worker.join(timeout=3)

    app = FastAPI(title="TripWeave", version="0.1.0", lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, error: RequestValidationError):
        return JSONResponse({"detail": [
            {key: issue[key] for key in ("loc", "msg", "type")} for issue in error.errors()
        ]}, status_code=422)

    @app.middleware("http")
    async def request_policy(request: Request, call_next):
        request_id = uuid4().hex
        start = perf_counter()
        origin = request.headers.get("origin")
        trusted = gateway_secret and secrets.compare_digest(
            request.headers.get("x-tripweave-gateway", "").encode(), gateway_secret.encode())
        operations.client_address.set(request.headers.get("x-tripweave-client") if trusted else None)
        if request.method in {"POST", "PUT", "PATCH", "DELETE"} and (production or origin) and origin not in allowed_origins:
            response = JSONResponse({"detail": "Request origin is not allowed."}, status_code=403)
        else:
            response = await call_next(request)
        if request.url.path.startswith("/api/") and request.url.path != "/api/v1/places/photo":
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Request-ID"] = request_id
        route = request.scope.get("route")
        log.info("request id=%s method=%s route=%s status=%d elapsed_ms=%.1f", request_id,
                 request.method, getattr(route, "path", "<unmatched>"), response.status_code,
                 (perf_counter() - start) * 1000)
        return response

    def database():
        with Session(engine, expire_on_commit=False) as db:
            yield db

    DB = Annotated[Session, Depends(database)]

    def current_user(request: Request, db: DB) -> User:
        token = request.cookies.get(cookie)
        session = db.get(LoginSession, token_digest(token)) if token else None
        if session is None or session.expires_at <= trips.now():
            raise HTTPException(401, "Sign in to access your trips.")
        user = db.get(User, session.user_id)
        if user is None:
            raise HTTPException(401, "Sign in to access your trips.")
        if require_verified and user.email_verified_at is None and (production or user.email is not None):
            raise HTTPException(401, "Verify your email before signing in.")
        return user

    async def acting_user(user: Annotated[User, Depends(current_user)]) -> User:
        # An async step runs in the request's own context, so the account is known to everything the request starts.
        provider_budget.account.set(user.id)
        return user

    Actor = Annotated[User, Depends(acting_user)]

    def set_session(db: Session, request: Request, response: Response, user: User):
        previous = request.cookies.get(cookie)
        if previous:
            db.execute(delete(LoginSession).where(LoginSession.token_hash == token_digest(previous)))
        token = secrets.token_urlsafe(32)
        db.add(LoginSession(token_hash=token_digest(token), user_id=user.id,
                            expires_at=trips.now() + SESSION_LENGTH))
        response.set_cookie(cookie, token, httponly=True, secure=secure, samesite="lax",
                            max_age=int(SESSION_LENGTH.total_seconds()))
        return schemas.Identity(email=user.email)

    def finish(db: Session, trip: Trip, role: str):
        db.flush()
        view = trips.detail(db, trip, role)
        db.commit()
        return view

    ctx = AppContext(engine=engine, redis=redis, worker_wake=worker_wake, cookie=cookie, secure=secure,
                     require_verified=require_verified, mail=mail, production=production, schema_heads=schema_heads,
                     allowed_origins=allowed_origins, embedded_planner=embedded_planner, DB=DB, Actor=Actor,
                     set_session=set_session, finish=finish, database=database, current_user=current_user)
    for module in routes.MODULES:
        module.register(app, ctx)

    return app


# Developer machines can opt in to a local key file (see local_env); it must be read before the app reads settings.
_local_settings = local_env.load_from_setting()
if _local_settings:
    logging.getLogger("tripweave").info("Loaded %d settings from TRIPWEAVE_ENV_FILE", len(_local_settings))
app = create_app()
