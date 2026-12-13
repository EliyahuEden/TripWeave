import hashlib
import json
import logging
import os
import secrets
from contextlib import asynccontextmanager
from datetime import UTC, date, time, timedelta
from threading import Event, Thread
from time import perf_counter
from typing import Annotated
from urllib.parse import urlsplit
from uuid import NAMESPACE_URL, uuid4, uuid5
from zoneinfo import ZoneInfo

from alembic.migration import MigrationContext
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse, RedirectResponse, StreamingResponse
from pwdlib import PasswordHash
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from . import account_links, evidence, operations, planner_worker, planning_runs, proposals, schemas, sharing, sharing_contracts, trip_copy, trips
from .catalog import CATALOG, sample_trip
from .database import database_url, expected_schema_heads, make_engine
from .feasibility import Result, unique_instant, validate
from .models import Activity, AssistantMessage, AuditEvent, HoursEstimate, LoginSession, Place, SavedCatalogPlace, TransitEstimate, Trip, TripCommitment, TripMember, User
from .planning_contracts import PlanningRequest, PlanningRunView, StarterRunRequest
from .starter_contracts import ApproveDraftVisit, ApprovedVisit, StarterBrief, StarterBriefUpdate, StarterBriefView
from . import account_export, assistant, commitments, itinerary_edits, group_planning, intercity, itinerary_import, itinerary_versions
from . import city_index, day_routes, trip_calendar, journey_drafts, local_env, place_reference, place_search, provider_budget, prompt_model, starter, travel_management, trip_outline, trip_prompt, walking_routes, weather
from .provider_http import ProviderUnavailable

log = logging.getLogger("uvicorn.error")
passwords = PasswordHash.recommended()
COOKIE = "tripweave_session"
SESSION_LENGTH = timedelta(days=14)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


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
        if not (secure and require_verified and https_origins and not embedded_planner
                and os.getenv("TRIPWEAVE_RATE_LIMITS") == "1" and os.getenv("REDIS_URL")):
            raise RuntimeError("Production requires secure cookies, verified email, HTTPS origins, Redis rate limits and an external planner.")
    cookie = "__Host-tripweave_session" if production else COOKIE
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

    Actor = Annotated[User, Depends(current_user)]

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

    @app.get("/api/v1/auth/session")
    def session_state(request: Request, db: DB) -> dict[str, bool]:
        """Whether this browser is signed in, answered without a 401 so pages can skip account requests for visitors."""
        try:
            current_user(request, db)
        except HTTPException:
            return {"signed_in": False}
        return {"signed_in": True}

    @app.get("/api/v1/auth/me")
    def identity(user: Actor) -> schemas.Identity:
        return schemas.Identity(email=user.email)

    @app.get("/api/v1/settings")
    def get_settings(user: Actor) -> travel_management.TravelSettings:
        return travel_management.read_settings(user)

    @app.get("/api/v1/account/export")
    def export_account(user: Actor, db: DB) -> account_export.AccountArchive:
        return account_export.build_archive(db, user)

    @app.put("/api/v1/settings")
    def update_settings(data: travel_management.TravelSettings, user: Actor, db: DB) -> travel_management.TravelSettings:
        user.travel_settings = data.model_dump()
        db.commit()
        return data

    @app.get("/api/v1/trips/{trip_id}/budget")
    def get_budget(trip_id: str, user: Actor, db: DB) -> travel_management.Budget:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        return travel_management.read_budget(trip, user)

    @app.put("/api/v1/trips/{trip_id}/budget")
    def update_budget(trip_id: str, data: travel_management.Budget, user: Actor, db: DB) -> travel_management.Budget:
        return travel_management.save_budget(db, trip_id, user, data)

    @app.post("/api/v1/auth/signup", status_code=201)
    def signup(data: schemas.Credentials, request: Request, response: Response, db: DB) -> schemas.Identity:
        operations.rate_limit(redis, "signup")
        token = request.cookies.get(cookie)
        session = db.get(LoginSession, token_digest(token)) if token else None
        guest = db.get(User, session.user_id) if session and session.expires_at > trips.now() else None
        email = data.email.casefold()
        password_hash = passwords.hash(data.password)
        try:
            if guest is not None and guest.email is None:
                fields = update(User).where(User.id == guest.id, User.email.is_(None))
                if db.execute(fields.values(email=email, password_hash=password_hash)).rowcount != 1:
                    raise HTTPException(409, "The guest session changed. Sign in again to continue.")
                db.refresh(guest)
                user = guest
            else:
                user = User(email=email, password_hash=password_hash)
                db.add(user)
            db.flush()
            if require_verified:
                account_links.send_link(db, user, "confirm", mail)
                return schemas.Identity(email=user.email, verification_required=True)
            identity = set_session(db, request, response, user)
            db.commit()
        except IntegrityError as exc:
            db.rollback()
            existing = db.scalar(select(User.id).where(User.email == email)) if production else None
            if existing is not None:
                return schemas.Identity(email=email, verification_required=True)
            raise HTTPException(409, "An account with this email already exists.") from exc
        return identity

    @app.post("/api/v1/auth/login")
    def login(data: schemas.Credentials, request: Request, response: Response, db: DB) -> schemas.Identity:
        operations.rate_limit(redis, "login", str(data.email))
        user = db.scalar(select(User).where(User.email == data.email.casefold()))
        if user is not None:
            db.execute(update(User).where(User.id == user.id).values(email=User.email))
            db.refresh(user)
        valid, replacement = passwords.verify_and_update(data.password, user.password_hash) if user and user.password_hash else (False, None)
        if not valid:
            if user is None:
                passwords.hash(data.password)
            raise HTTPException(401, "Email or password is incorrect.")
        if require_verified and user.email_verified_at is None:
            raise HTTPException(403, "Verify your email before signing in.")
        if replacement:
            user.password_hash = replacement
        identity = set_session(db, request, response, user)
        db.commit()
        return identity

    @app.post("/api/v1/auth/account-link/{purpose}", status_code=204)
    def account_mail(purpose: account_links.Kind, data: schemas.AccountEmail, db: DB):
        operations.rate_limit(redis, "mail", str(data.email))
        if mail is None:
            raise HTTPException(503, "Account email delivery is not configured for this environment.")
        user = db.scalar(select(User).where(User.email == data.email.casefold()))
        if user is not None and (purpose == "reset" or user.email_verified_at is None):
            account_links.send_link(db, user, purpose, mail)

    @app.post("/api/v1/auth/complete/{purpose}")
    def complete_account(purpose: account_links.Kind, data: schemas.PasswordReset,
                         request: Request, response: Response, db: DB) -> schemas.Identity:
        operations.rate_limit(redis, "complete")
        user = account_links.consume(db, data.token, purpose)
        user.password_hash = passwords.hash(data.password)
        user.email_verified_at = trips.now()
        account_links.revoke_sessions(db, user.id)
        result = set_session(db, request, response, user)
        db.commit()
        return result

    @app.post("/api/v1/auth/guest", status_code=201)
    def guest_login(request: Request, response: Response, db: DB) -> schemas.Identity:
        try:
            return schemas.Identity(email=current_user(request, db).email)
        except HTTPException as exc:
            if exc.status_code != 401:
                raise
        if production:
            raise HTTPException(401, "Create a verified account or sign in to save private trips.")
        operations.rate_limit(redis, "guest")
        user = User()
        db.add(user)
        db.flush()
        identity = set_session(db, request, response, user)
        db.commit()
        return identity

    @app.post("/api/v1/auth/logout", status_code=204)
    def logout(request: Request, response: Response, db: DB):
        token = request.cookies.get(cookie)
        if token:
            db.execute(delete(LoginSession).where(LoginSession.token_hash == token_digest(token)))
            db.commit()
        response.delete_cookie(cookie, secure=secure, httponly=True, samesite="lax")

    @app.get("/api/v1/sample")
    def preview() -> schemas.TripView:
        return sample_trip()

    @app.get("/api/v1/sample/places")
    def catalog() -> list[schemas.SamplePlace]:
        return list(CATALOG.values())

    @app.get("/api/v1/catalog/saved")
    def saved_catalog(user: Actor, db: DB) -> list[str]:
        return list(db.scalars(select(SavedCatalogPlace.place_id).where(SavedCatalogPlace.user_id == user.id)
                               .order_by(SavedCatalogPlace.saved_at.desc(), SavedCatalogPlace.place_id)))

    @app.put("/api/v1/catalog/saved/{place_id}", status_code=204)
    def save_catalog_place(place_id: str, user: Actor, db: DB):
        if place_id not in CATALOG:
            raise HTTPException(404, "Sample place not found.")
        if db.get(SavedCatalogPlace, (user.id, place_id)) is None:
            db.add(SavedCatalogPlace(user_id=user.id, place_id=place_id, saved_at=trips.now()))
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                if db.get(SavedCatalogPlace, (user.id, place_id)) is None:
                    raise

    @app.delete("/api/v1/catalog/saved/{place_id}", status_code=204)
    def unsave_catalog_place(place_id: str, user: Actor, db: DB):
        db.execute(delete(SavedCatalogPlace).where(
            SavedCatalogPlace.user_id == user.id, SavedCatalogPlace.place_id == place_id,
        ))
        db.commit()

    @app.get("/api/v1/trips")
    def list_trips(user: Actor, db: DB) -> list[schemas.TripCard]:
        rows = db.execute(select(Trip, TripMember.role).join(TripMember, TripMember.trip_id == Trip.id)
                          .where(TripMember.user_id == user.id, Trip.start_date.is_not(None))
                          .order_by(Trip.archived, Trip.start_date.desc(), Trip.id)).all()
        ids = [trip.id for trip, _ in rows]
        counts = dict(db.execute(select(Activity.trip_id, func.count()).where(Activity.trip_id.in_(ids))
                                 .group_by(Activity.trip_id)).all()) if ids else {}
        changed = dict(db.execute(select(AuditEvent.trip_id, func.max(AuditEvent.recorded_at)).where(AuditEvent.trip_id.in_(ids))
                                  .group_by(AuditEvent.trip_id)).all()) if ids else {}
        return [schemas.TripCard(**trips.summary(db, trip, role).model_dump(), place_count=counts.get(trip.id, 0),
                                 updated_at=changed[trip.id].replace(tzinfo=UTC).isoformat() if changed.get(trip.id) else None)
                for trip, role in rows]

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

    @app.post("/api/v1/trips", status_code=201)
    def create(data: schemas.TripInput, user: Actor, db: DB) -> schemas.TripView:
        return finish(db, trips.create_trip(db, user.id, data), "owner")

    @app.post("/api/v1/trip-briefs/interpret")
    def interpret_trip_brief(data: trip_prompt.PromptRequest) -> trip_prompt.PromptBrief:
        return trip_prompt.interpret(data)

    @app.get("/api/v1/destinations/search")
    def search_destinations(q: Annotated[str, Query(min_length=2, max_length=120)]) -> list[city_index.City]:
        return city_index.search(q)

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

    @app.post("/api/v1/walking-route")
    def preview_walk(data: walking_routes.WalkRequest, user: Actor, db: DB) -> walking_routes.WalkRoute:
        actor = user.id
        db.rollback()
        operations.rate_limit(redis, "walking_route", actor, required=True)
        try:
            return walking_routes.preview(data.stops)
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

    class AssistantAsk(schemas.Payload):
        text: Annotated[str, Field(min_length=1, max_length=2000)]
        stop_context: assistant.StopContext | None = None

    class AssistantState(BaseModel):
        available: bool
        live_places: bool
        messages: list[assistant.MessageView]

    @app.get("/api/v1/assistant/capabilities")
    def assistant_capabilities() -> dict[str, bool]:
        return {"available": assistant.configured() is not None, "live_places": place_search.configured() is not None}

    @app.get("/api/v1/trips/{trip_id}/assistant")
    def assistant_state(trip_id: str, user: Actor, db: DB) -> AssistantState:
        trips.trip_access(db, trip_id, user.id, allow_draft=True)
        return AssistantState(available=assistant.configured() is not None,
                              live_places=place_search.configured() is not None,
                              messages=assistant.history(db, trip_id))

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
                                  routes=day_routes.configured(), context=data.stop_context)

        def lines():
            for event in events:
                yield json.dumps(event, default=lambda value: value.model_dump(mode="json")) + "\n"

        return StreamingResponse(lines(), media_type="application/x-ndjson",
                                 headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

    class DayAsk(schemas.Payload):
        day: Annotated[int, Field(ge=1, le=366)]
        text: Annotated[str, Field(min_length=1, max_length=2000)]

    class PlanDays(schemas.Payload):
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
                                     place_search.configured(), routes=day_routes.configured())

        def lines():
            for event in events:
                yield json.dumps(event, default=lambda value: value.model_dump(mode="json")) + "\n"

        return StreamingResponse(lines(), media_type="application/x-ndjson",
                                 headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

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

        def lines():
            for event in events:
                yield json.dumps(event, default=lambda value: value.model_dump(mode="json")) + "\n"

        return StreamingResponse(lines(), media_type="application/x-ndjson",
                                 headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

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

    @app.get("/api/v1/sample/lisbon")
    def lisbon_preview() -> schemas.TripView:
        return sample_trip("lisbon")

    @app.post("/api/v1/trips/sample/lisbon", status_code=201)
    def copy_lisbon(user: Actor, db: DB) -> schemas.TripView:
        return finish(db, trips.seed_trip(db, user.id, "lisbon"), "owner")

    @app.post("/api/v1/trips/sample", status_code=201)
    def copy_sample(user: Actor, db: DB) -> schemas.TripView:
        return finish(db, trips.seed_trip(db, user.id), "owner")

    @app.get("/api/v1/trips/{trip_id}")
    def get_trip(trip_id: str, user: Actor, db: DB) -> schemas.TripView:
        return trips.detail(db, *trips.trip_access(db, trip_id, user.id))

    @app.put("/api/v1/trips/{trip_id}/notes")
    def update_trip_notes(trip_id: str, data: schemas.TripNotesUpdate, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "trip.notes_updated")
        trip.notes = data.notes
        return finish(db, trip, role)

    @app.put("/api/v1/trips/{trip_id}/stages")
    def update_stages(trip_id: str, data: schemas.TripStagesUpdate, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "trip.stages_updated")
        destinations = trips.summary(db, trip, role).destinations
        ordered = trips.validate_stages(data.stages, trip.start_date, trip.end_date, destinations)
        stages = [stage.model_dump(mode="json") for stage in ordered]
        zones = trips.stage_zones(stages)
        trips.protect_activity_times(db, trip, trip.timezone, zones)
        commitments.require_covered(db, trip.id, commitments.calendar(trip.start_date, trip.end_date, trip.timezone, zones))
        trip.stages = stages
        return finish(db, trip, role)

    @app.get("/api/v1/trips/{trip_id}/calendar")
    def trip_calendar_file(trip_id: str, user: Actor, db: DB) -> Response:
        trip, _ = trips.trip_access(db, trip_id, user.id)
        return Response(trip_calendar.build(db, trip, trips.now().replace(tzinfo=UTC)), media_type="text/calendar; charset=utf-8",
                        headers={"Content-Disposition": f'attachment; filename="{trip_calendar.filename(trip)}"'})

    @app.get("/api/v1/trips/{trip_id}/forecast")
    def trip_forecast(trip_id: str, day: date, user: Actor, db: DB) -> weather.Forecast | None:
        trip, role = trips.trip_access(db, trip_id, user.id)
        if not trip.start_date <= day <= trip.end_date:
            raise HTTPException(422, "Choose a day within the trip dates.")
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

    @app.get("/api/v1/trips/{trip_id}/intercity/evidence")
    def intercity_evidence(trip_id: str, user: Actor, db: DB) -> intercity.EvidenceView:
        trip, role = trips.trip_access(db, trip_id, user.id)
        cities = trips.summary(db, trip, role).destinations
        return intercity.view(trip, cities, trips.now().date())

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

    @app.put("/api/v1/trips/{trip_id}/intercity/evidence")
    def save_intercity_evidence(trip_id: str, data: intercity.EvidenceUpdate, user: Actor, db: DB) -> intercity.EvidenceView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        cities = trips.summary(db, trip, role).destinations
        at = trips.now().replace(tzinfo=UTC)
        intercity.replace_evidence(db, trip, user.id, cities, data, at)
        result = intercity.view(trip, cities, at.date())
        db.commit()
        return result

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

    @app.get("/api/v1/trips/{trip_id}/state")
    def trip_state(trip_id: str, user: Actor, db: DB) -> sharing_contracts.TripState:
        trip, role = trips.trip_access(db, trip_id, user.id)
        return sharing_contracts.TripState(revision=trip.revision, role=role)

    @app.get("/api/v1/trips/{trip_id}/collaboration")
    def trip_collaboration(trip_id: str, user: Actor, db: DB) -> sharing_contracts.CollaborationView:
        trip, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        return sharing.collaboration(db, trip)

    @app.get("/api/v1/trips/{trip_id}/suggestions")
    def trip_suggestions(trip_id: str, user: Actor, db: DB) -> group_planning.GroupPlan:
        trip, role = trips.trip_access(db, trip_id, user.id)
        return group_planning.view(db, trip, user.id, role)

    @app.post("/api/v1/trips/{trip_id}/suggestions", status_code=201)
    def create_suggestion(trip_id: str, data: group_planning.SuggestionInput, user: Actor, db: DB) -> group_planning.GroupPlan:
        return group_planning.suggest(db, trip_id, user.id, data)

    @app.put("/api/v1/trips/{trip_id}/suggestions/{suggestion_id}/vote")
    def vote_on_suggestion(trip_id: str, suggestion_id: str, data: group_planning.Ballot,
                           user: Actor, db: DB) -> group_planning.GroupPlan:
        return group_planning.cast_ballot(db, trip_id, user.id, suggestion_id, data)

    @app.post("/api/v1/trips/{trip_id}/suggestions/{suggestion_id}/add")
    def add_suggestion_to_day(trip_id: str, suggestion_id: str, data: group_planning.ScheduleSuggestion,
                              user: Actor, db: DB) -> group_planning.GroupPlan:
        return group_planning.decide(db, trip_id, user.id, suggestion_id, data.revision, data.day)

    @app.post("/api/v1/trips/{trip_id}/suggestions/{suggestion_id}/dismiss")
    def dismiss_suggestion(trip_id: str, suggestion_id: str, data: schemas.Revision, user: Actor, db: DB) -> group_planning.GroupPlan:
        return group_planning.decide(db, trip_id, user.id, suggestion_id, data.revision)

    @app.post("/api/v1/trips/{trip_id}/invitations", status_code=201)
    def create_invitation(trip_id: str, data: sharing_contracts.InviteCreate, user: Actor,
                          db: DB) -> sharing_contracts.CreatedInvitation:
        trip, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        return sharing.make_invite(db, trip, user.id, data.role)

    @app.delete("/api/v1/trips/{trip_id}/invitations/{invite_id}", status_code=204)
    def revoke_invitation(trip_id: str, invite_id: str, user: Actor, db: DB):
        _, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        sharing.revoke_invite(db, trip_id, user.id, invite_id)

    @app.post("/api/v1/invitations/inspect")
    def inspect_invitation(data: sharing_contracts.LinkToken, db: DB) -> sharing_contracts.InvitationPreview:
        return sharing.invite_preview(db, data.token)

    @app.post("/api/v1/invitations/redeem")
    def accept_invitation(data: sharing_contracts.LinkToken, user: Actor, db: DB) -> sharing_contracts.JoinedTrip:
        return sharing_contracts.JoinedTrip(trip_id=sharing.redeem(db, data.token, user))

    @app.put("/api/v1/trips/{trip_id}/members/{member_id}")
    def update_member(trip_id: str, member_id: str, data: sharing_contracts.RoleChange, user: Actor,
                      db: DB) -> sharing_contracts.CollaborationView:
        trip, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        return sharing.change_member(db, trip, user.id, member_id, data.revision, data.role)

    @app.delete("/api/v1/trips/{trip_id}/members/{member_id}")
    def remove_member(trip_id: str, member_id: str, data: schemas.Revision, user: Actor,
                      db: DB) -> sharing_contracts.CollaborationView:
        trip, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        return sharing.change_member(db, trip, user.id, member_id, data.revision, None)

    @app.post("/api/v1/trips/{trip_id}/share", status_code=201)
    def publish_itinerary(trip_id: str, data: schemas.Revision, user: Actor, db: DB) -> sharing_contracts.CreatedShare:
        trip, role = trips.trip_access(db, trip_id, user.id)
        sharing.require_owner(role)
        return sharing.publish(db, trip, user.id, data.revision)

    @app.delete("/api/v1/trips/{trip_id}/share", status_code=204)
    def remove_share(trip_id: str, user: Actor, db: DB):
        _, role = trips.trip_access(db, trip_id, user.id)
        sharing.require_owner(role)
        sharing.active_trip_lock(db, trip_id, user.id, owner_only=True)
        sharing.revoke_share(db, trip_id)
        db.commit()

    @app.post("/api/v1/shared-itinerary", response_model_exclude_defaults=True)
    def read_shared_itinerary(data: sharing_contracts.LinkToken, db: DB) -> sharing_contracts.PublicItinerary:
        return sharing.public_itinerary(db, data.token)

    @app.get("/api/v1/trips/{trip_id}/feasibility")
    def check_trip(trip_id: str, user: Actor, db: DB) -> Result:
        trip, _ = trips.trip_access(db, trip_id, user.id)
        plan = evidence.snapshot(db, trip)
        return validate(plan.stops, plan.zone, **plan.options())

    @app.put("/api/v1/trips/{trip_id}/planning-limits")
    def update_limits(trip_id: str, data: schemas.PlanningLimits, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "planning.limits_updated")
        trip.daily_limit_minutes = data.daily_limit_minutes
        trip.preferred_daily_minutes = data.preferred_daily_minutes
        return finish(db, trip, role)

    @app.get("/api/v1/trips/{trip_id}/evidence/{day}")
    def day_evidence(trip_id: str, day: date, user: Actor, db: DB) -> schemas.EvidenceView:
        trip, _ = trips.trip_access(db, trip_id, user.id)
        trips.require_day(db, trip_id, day)
        return evidence.for_day(db, trip, day)

    @app.put("/api/v1/trips/{trip_id}/evidence/{day}/hours/{activity_id}")
    def save_hours(trip_id: str, day: date, activity_id: str, data: schemas.HoursInput,
                   user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "planning.hours_saved")
        evidence.ensure_on_day(db, trip_id, day, activity_id)
        zone = ZoneInfo(trips.stage_zones(trip.stages).get(day, trip.timezone))
        if data.opens_at is not None and any(unique_instant(day, value, zone) is None
                                             for value in (data.opens_at, data.closes_at)):
            raise HTTPException(422, "Choose opening hours outside the clock change.")
        evidence.upsert(db, HoursEstimate, trip_id, day, data.source, {"activity_id": activity_id},
                        {"opens_at": data.opens_at, "closes_at": data.closes_at, "timezone": zone.key})
        return finish(db, trip, role)

    @app.put("/api/v1/trips/{trip_id}/evidence/{day}/transit/{from_id}/{to_id}")
    def save_transit(trip_id: str, day: date, from_id: str, to_id: str, data: schemas.TransitInput,
                     user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "planning.transit_saved")
        if from_id == to_id:
            raise HTTPException(422, "Choose two different activities.")
        evidence.ensure_on_day(db, trip_id, day, from_id, to_id)
        evidence.upsert(db, TransitEstimate, trip_id, day, data.source, {"from_id": from_id, "to_id": to_id},
                        {"minutes": data.minutes})
        return finish(db, trip, role)

    @app.delete("/api/v1/trips/{trip_id}/evidence/{day}/hours/{activity_id}")
    def delete_hours(trip_id: str, day: date, activity_id: str, data: schemas.Revision,
                     user: Actor, db: DB) -> schemas.TripView:
        return delete_estimate(db, trip_id, day, HoursEstimate, {"activity_id": activity_id}, data, user)

    @app.delete("/api/v1/trips/{trip_id}/evidence/{day}/transit/{from_id}/{to_id}")
    def delete_transit(trip_id: str, day: date, from_id: str, to_id: str, data: schemas.Revision,
                       user: Actor, db: DB) -> schemas.TripView:
        return delete_estimate(db, trip_id, day, TransitEstimate, {"from_id": from_id, "to_id": to_id}, data, user)

    def delete_estimate(db: Session, trip_id: str, day: date, model, keys: dict, data: schemas.Revision, user: User):
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "planning.estimate_removed")
        row = db.get(model, dict(trip_id=trip_id, day=day, **keys))
        if row is None:
            raise HTTPException(404, "Estimate not found.")
        db.delete(row)
        return finish(db, trip, role)

    @app.get("/api/v1/trips/{trip_id}/history")
    def trip_history(trip_id: str, user: Actor, db: DB, before: int | None = None) -> list[sharing_contracts.HistoryEvent]:
        trips.trip_access(db, trip_id, user.id, write=True)
        members = {item.id: item.email for item in db.scalars(select(User).join(TripMember).where(TripMember.trip_id == trip_id))}
        query = select(AuditEvent).where(AuditEvent.trip_id == trip_id)
        if before is not None:
            query = query.where(AuditEvent.revision < before)
        return [
            sharing_contracts.HistoryEvent(revision=row.revision, action=row.action,
                actor="You" if row.actor_id == user.id else members.get(row.actor_id) or "Trip member",
                recorded_at=row.recorded_at.replace(tzinfo=UTC))
            for row in db.scalars(query.order_by(AuditEvent.revision.desc()).limit(25))
        ]

    @app.get("/api/v1/trips/{trip_id}/versions")
    def itinerary_revisions(trip_id: str, user: Actor, db: DB) -> list[int]:
        trips.trip_access(db, trip_id, user.id, write=True)
        return itinerary_versions.list_versions(db, trip_id)

    @app.get("/api/v1/trips/{trip_id}/versions/{version}")
    def preview_revision(trip_id: str, version: int, user: Actor, db: DB) -> itinerary_versions.VersionReview:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        review, _ = itinerary_versions.preview(db, trip, version)
        return review

    @app.post("/api/v1/trips/{trip_id}/versions/{version}/restore")
    def restore_revision(trip_id: str, version: int, data: schemas.Revision, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        itinerary_versions.restore(db, trip, version, data.revision, user.id)
        return finish(db, trip, role)

    @app.get("/api/v1/trips/{trip_id}/commitments")
    def list_commitments(trip_id: str, user: Actor, db: DB) -> commitments.CommitmentList:
        trip, _ = trips.trip_access(db, trip_id, user.id)
        days = commitments.calendar(trip.start_date, trip.end_date, trip.timezone, trips.stage_zones(trip.stages))
        return commitments.CommitmentList(revision=trip.revision, items=[
            commitments.view(row, trip.timezone, days) for row in commitments.rows(db, trip_id)
        ])

    @app.post("/api/v1/trips/{trip_id}/commitments", status_code=201)
    def add_commitment(trip_id: str, data: commitments.CommitmentInput, user: Actor, db: DB) -> commitments.CreatedCommitment:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "commitment.created")
        if data.departure_city is not None:
            cities = trips.summary(db, trip, role).destinations
            if data.departure_city not in cities or data.arrival_city not in cities:
                raise HTTPException(422, "Choose transfer cities from this trip.")
        if len(commitments.rows(db, trip_id)) >= 60:
            raise HTTPException(422, "Remove a commitment before adding another.")
        days = commitments.calendar(trip.start_date, trip.end_date, trip.timezone, trips.stage_zones(trip.stages))
        row = commitments.create(trip, data, days)
        db.add(row)
        db.commit()
        return commitments.CreatedCommitment(**commitments.view(row, trip.timezone, days).model_dump(), revision=trip.revision)

    @app.delete("/api/v1/trips/{trip_id}/commitments/{commitment_id}")
    def remove_commitment(trip_id: str, commitment_id: str, data: schemas.Revision, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        row = db.scalar(select(TripCommitment).where(TripCommitment.trip_id == trip_id, TripCommitment.id == commitment_id))
        if row is None:
            raise HTTPException(404, "Commitment not found.")
        trips.bump(db, trip, data.revision, user.id, "commitment.deleted")
        db.delete(row)
        return finish(db, trip, role)

    @app.get("/api/v1/trips/{trip_id}/starter-brief")
    def get_starter_brief(trip_id: str, user: Actor, db: DB) -> StarterBriefView:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        return StarterBriefView(revision=trip.revision, brief=trip.starter_brief)

    @app.put("/api/v1/trips/{trip_id}/starter-brief")
    def update_starter_brief(trip_id: str, data: StarterBriefUpdate, user: Actor, db: DB) -> StarterBriefView:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        brief = StarterBrief.model_validate(data.model_dump(exclude={"revision"}))
        starter.save_brief(db, trip, user.id, data.revision, brief)
        return StarterBriefView(revision=trip.revision, brief=brief)

    @app.get("/api/v1/trips/{trip_id}/starter-runs")
    def starter_history(trip_id: str, user: Actor, db: DB) -> list[PlanningRunView]:
        trips.trip_access(db, trip_id, user.id, write=True)
        return planning_runs.history(db, trip_id, user.id, kind="starter")

    @app.post("/api/v1/trips/{trip_id}/starter-runs", status_code=202)
    def start_starter_run(trip_id: str, data: StarterRunRequest, user: Actor, db: DB) -> PlanningRunView:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        command = PlanningRequest(revision=data.revision, request_key=data.request_key, prompt="Generate a trip draft")
        row = planning_runs.create(db, trip, user.id, command, kind="starter")
        worker_wake.set()
        planner_worker.notify(redis)
        return planning_runs.view(db, row)

    @app.post("/api/v1/trips/{trip_id}/planning-runs", status_code=202)
    def start_planning(trip_id: str, data: PlanningRequest, user: Actor, db: DB) -> PlanningRunView:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        row = planning_runs.create(db, trip, user.id, data)
        worker_wake.set()
        planner_worker.notify(redis)
        return planning_runs.view(db, row)

    @app.get("/api/v1/trips/{trip_id}/planning-runs")
    def planning_history(trip_id: str, user: Actor, db: DB) -> list[PlanningRunView]:
        trips.trip_access(db, trip_id, user.id)
        return planning_runs.history(db, trip_id, user.id)

    @app.get("/api/v1/trips/{trip_id}/planning-runs/{run_id}")
    def get_planning_run(trip_id: str, run_id: str, user: Actor, db: DB) -> PlanningRunView:
        trips.trip_access(db, trip_id, user.id)
        return planning_runs.view(db, planning_runs.get_owned(db, trip_id, user.id, run_id))

    @app.post("/api/v1/trips/{trip_id}/planning-runs/{run_id}/cancel")
    def cancel_planning(trip_id: str, run_id: str, user: Actor, db: DB) -> PlanningRunView:
        trips.trip_access(db, trip_id, user.id)
        return planning_runs.cancel(db, planning_runs.get_owned(db, trip_id, user.id, run_id))

    @app.post("/api/v1/trips/{trip_id}/import-preview")
    def preview_import(trip_id: str, data: itinerary_import.ImportRequest, user: Actor,
                       db: DB) -> itinerary_import.ImportPreview:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        return itinerary_import.preview(db, trip, user.id, data)

    @app.post("/api/v1/trips/{trip_id}/schedule-options")
    def compare_saved_day(trip_id: str, data: schemas.CompareSavedDay, user: Actor, db: DB) -> list[schemas.SavedDayOption]:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        return proposals.compare_saved_day(db, trip, user.id, data)

    @app.get("/api/v1/trips/{trip_id}/schedule-options/applied")
    def applied_saved_schedule(trip_id: str, user: Actor, db: DB) -> schemas.AppliedSchedule | None:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        return proposals.latest_applied_schedule(db, trip, user.id)

    @app.post("/api/v1/trips/{trip_id}/schedule-proposals")
    def preview_schedule(trip_id: str, data: schemas.SchedulePreview, user: Actor, db: DB) -> schemas.ScheduleProposal:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        if trip.archived or trip.revision != data.revision:
            raise HTTPException(409, "Trip changed or is archived. Reload before previewing.")
        draft = proposals.draft(db, trip, user.id, data.route_day)
        view, row = draft.view, draft.proposal
        if row is not None:
            db.add(row)
            db.flush()
            view.id = row.id
            db.commit()
        return view

    @app.post("/api/v1/trips/{trip_id}/schedule-proposals/{proposal_id}/apply")
    def approve_schedule(trip_id: str, proposal_id: str, data: schemas.Revision,
                         user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        proposals.apply(db, trip, user.id, proposal_id, data.revision)
        return finish(db, trip, role)

    @app.post("/api/v1/trips/{trip_id}/schedule-proposals/{proposal_id}/visit")
    def approve_draft_visit(trip_id: str, proposal_id: str, data: ApproveDraftVisit, user: Actor, db: DB) -> ApprovedVisit:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        applied_id = starter.approve_visit(db, trip, user.id, proposal_id, data)
        return ApprovedVisit(trip=finish(db, trip, role), proposal_id=applied_id)

    @app.post("/api/v1/trips/{trip_id}/schedule-proposals/{proposal_id}/undo")
    def undo_schedule(trip_id: str, proposal_id: str, data: schemas.Revision,
                      user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        proposals.undo(db, trip, user.id, proposal_id, data.revision)
        return finish(db, trip, role)

    @app.put("/api/v1/trips/{trip_id}")
    def edit_trip(trip_id: str, data: schemas.TripUpdate, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "trip.updated")
        try:
            trips.validate_stages([schemas.TripStage.model_validate(stage) for stage in trip.stages or []],
                                  data.start_date, data.end_date, data.destinations)
        except HTTPException as exc:
            raise HTTPException(409, "Update the journey stages before changing their destinations or dates.") from exc
        zones = trips.stage_zones(trip.stages)
        trips.protect_activity_times(db, trip, data.timezone, zones)
        commitments.require_covered(db, trip.id, commitments.calendar(data.start_date, data.end_date, data.timezone, zones))
        trips.update_calendar(db, trip, data)
        if trip.intercity_estimates:
            trip.intercity_estimates = intercity.keep_for_destinations(trip.intercity_estimates, data.destinations)
        for key in ("name", "start_date", "end_date", "timezone"):
            setattr(trip, key, getattr(data, key))
        if "preferences" in data.model_fields_set:
            trip.preferences = data.preferences.model_dump() if data.preferences is not None else None
        return finish(db, trip, role)

    @app.post("/api/v1/trips/{trip_id}/archive")
    def archive(trip_id: str, data: schemas.Revision, user: Actor, db: DB, archived: bool = True) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        if role != "owner":
            raise HTTPException(403, "Owner access is required.")
        trips.bump(db, trip, data.revision, user.id, "trip.archived" if archived else "trip.restored",
                   allow_archived=True, owner_only=True)
        trip.archived = archived
        if archived:
            sharing.on_archive(db, trip_id)
        return finish(db, trip, role)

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
        target.insert(data.position, activity)
        for index, row in enumerate(target):
            row.position = index
        return finish(db, trip, role)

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

    @app.post("/api/v1/trips/{trip_id}/copy", status_code=201)
    def copy_trip(trip_id: str, data: schemas.CopyTrip, user: Actor, db: DB) -> schemas.TripView:
        source, _ = trips.trip_access(db, trip_id, user.id)
        return finish(db, trip_copy.copy_trip(db, source, user.id, data.name, data.start_date), "owner")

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

    return app


# Developer machines can opt in to a local key file (see local_env); it must be read before the app reads settings.
_local_settings = local_env.load_from_setting()
if _local_settings:
    logging.getLogger("tripweave").info("Loaded %d settings from TRIPWEAVE_ENV_FILE", len(_local_settings))
app = create_app()
