import logging
import os
import smtplib
import ssl
from datetime import timedelta
from email.message import EmailMessage
from hashlib import sha256
from secrets import token_hex
from typing import Literal
from urllib.parse import urlparse

from fastapi import HTTPException
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from . import trips
from .models import AccountLink, LoginSession, User

Kind = Literal["confirm", "reset"]
LOG = logging.getLogger("uvicorn.error")


def mailer():
    origin = os.getenv("TRIPWEAVE_PUBLIC_URL", "").rstrip("/")
    host = os.getenv("TRIPWEAVE_SMTP_HOST")
    user = os.getenv("TRIPWEAVE_SMTP_USER")
    password = os.getenv("TRIPWEAVE_SMTP_PASSWORD")
    sender = os.getenv("TRIPWEAVE_SMTP_FROM")
    if not all((host, user, password, sender, origin)):
        return None
    parsed = urlparse(origin)
    if parsed.scheme != "https" or not parsed.hostname or parsed.path or parsed.query or parsed.fragment:
        raise ValueError("TRIPWEAVE_PUBLIC_URL must be the public HTTPS origin.")
    port = int(os.getenv("TRIPWEAVE_SMTP_PORT", "465"))

    def deliver(email: str, kind: Kind, token: str):
        message = EmailMessage()
        message["From"] = sender
        message["To"] = email
        message["Subject"] = "Verify your TripWeave email" if kind == "confirm" else "Reset your TripWeave password"
        message.set_content(f"{message['Subject']} using this one-time link:\n\n{origin}/account#{kind}.{token}\n\n"
                            "If you did not request this, you can ignore this email.")
        with smtplib.SMTP_SSL(host, port, timeout=5, context=ssl.create_default_context()) as connection:
            connection.login(user, password)
            connection.send_message(message)

    return deliver


def fingerprint(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def send_link(db: Session, user: User, kind: Kind, deliver):
    now = trips.now()
    user_id, recipient = user.id, user.email
    db.execute(update(User).where(User.id == user_id).values(email=User.email))
    recent = db.scalar(select(func.count()).select_from(AccountLink).where(
        AccountLink.user_id == user_id, AccountLink.created_at > now - timedelta(hours=1),
    ))
    if recent >= 5:
        db.commit()
        return
    token = token_hex(32)
    db.add(AccountLink(token_hash=fingerprint(token), user_id=user_id, purpose=kind,
                       created_at=now, expires_at=now + timedelta(minutes=30)))
    db.commit()
    try:
        deliver(recipient, kind, token)
    except (OSError, smtplib.SMTPException):
        LOG.warning("account link mail delivery failed purpose=%s", kind)


def consume(db: Session, token: str, kind: Kind) -> User:
    lookup = fingerprint(token)
    entry = db.get(AccountLink, lookup)
    if entry is None or entry.purpose != kind:
        raise HTTPException(400, "This account link is unavailable. Request a new link.")
    db.execute(update(User).where(User.id == entry.user_id).values(email=User.email))
    changed = db.execute(update(AccountLink).where(
        AccountLink.token_hash == lookup, AccountLink.used_at.is_(None), AccountLink.expires_at > trips.now(),
    ).values(used_at=trips.now()))
    if changed.rowcount != 1:
        raise HTTPException(400, "This account link is unavailable. Request a new link.")
    user = db.get(User, entry.user_id)
    db.execute(update(AccountLink).where(AccountLink.user_id == entry.user_id, AccountLink.used_at.is_(None)).values(used_at=trips.now()))
    return user


def revoke_sessions(db: Session, user_id: str):
    db.execute(delete(LoginSession).where(LoginSession.user_id == user_id))
