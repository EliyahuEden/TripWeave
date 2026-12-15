"""Sign-up, sign-in, guest sessions, settings and account export."""

from fastapi import FastAPI, HTTPException, Request, Response
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from .. import account_export, account_links, operations, removal, schemas, travel_management, trips
from .context import AppContext, passwords, token_digest
from ..models import LoginSession, User


def register(app: FastAPI, ctx: AppContext) -> None:
    redis = ctx.redis
    cookie = ctx.cookie
    secure = ctx.secure
    require_verified = ctx.require_verified
    mail = ctx.mail
    production = ctx.production
    DB = ctx.DB
    Actor = ctx.Actor
    set_session = ctx.set_session
    current_user = ctx.current_user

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

    class DeleteAccount(schemas.Payload):
        password: str = ""

    @app.post("/api/v1/account/delete", status_code=204)
    def delete_account(data: DeleteAccount, request: Request, response: Response, user: Actor, db: DB):
        """Delete the account and everything it owns. An account with a password must confirm it."""
        if user.password_hash:
            operations.rate_limit(redis, "login", user.email)
            if not passwords.verify(data.password, user.password_hash):
                raise HTTPException(403, "That password is not right.")
        removal.delete_account(db, user)
        db.commit()
        response.delete_cookie(cookie, secure=secure, httponly=True, samesite="lax")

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
