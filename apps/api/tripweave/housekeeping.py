"""Old rows nobody needs: lapsed sessions, used or expired account links, empty guest accounts, last month's budgets."""

from datetime import timedelta

from sqlalchemy import delete, exists, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import place_expiry, trips
from .models import AccountLink, LoginSession, ProviderAccountBudget, TripMember, User

GUESTS_PER_PASS = 200


def clean(engine) -> dict[str, int]:
    now = trips.now()
    found = {}
    with Session(engine) as db:
        found["sessions"] = db.execute(delete(LoginSession).where(LoginSession.expires_at <= now)).rowcount
        found["links"] = db.execute(delete(AccountLink).where(AccountLink.expires_at <= now - timedelta(days=1))).rowcount
        found["budgets"] = db.execute(delete(ProviderAccountBudget).where(
            ProviderAccountBudget.date < (now - timedelta(days=30)).date())).rowcount
        found["place_cards"] = place_expiry.expire(db)
        db.commit()
        # A guest (or a deleted account) with no session and no trips. One still named in someone's history is kept.
        idle = select(User.id).where(User.email.is_(None), ~exists().where(LoginSession.user_id == User.id),
                                     ~exists().where(TripMember.user_id == User.id)).limit(GUESTS_PER_PASS)
        found["guests"] = 0
        for user_id in list(db.scalars(idle)):
            try:
                with db.begin_nested():
                    db.execute(delete(User).where(User.id == user_id))
                found["guests"] += 1
            except IntegrityError:
                continue
        db.commit()
    return found
