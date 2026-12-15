"""Google place details are cached, not kept: a month after an answer, its place cards lose everything but the place id.

Google's Places terms let an app store a place id without limit, but coordinates and the rest of a place's content only for
a short cache (about 30 days). A stop the traveller saved keeps its own row (name, category, coordinates, place id) because
it is part of their plan; the cards in old chat answers are the cache, so they expire here. Search again to see current details."""

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import trips
from .models import AssistantMessage

LIFETIME = timedelta(days=30)
# What a card keeps: enough to recognise the place and open it in Google Maps by its id.
KEEP = {"ref", "provider_id", "name", "kind", "category", "source", "maps_url", "duration_minutes"}
GOOGLE_CONTENT = {"latitude", "longitude", "address", "rating", "rating_count", "price_level", "summary", "open_now", "hours",
                  "upcoming_hours", "photo", "website"}


def _is_card(value: object) -> bool:
    return isinstance(value, dict) and "provider_id" in value and bool(GOOGLE_CONTENT & value.keys())


def strip(value):
    """The same content with every place card reduced. Returns the input object itself when nothing needed stripping."""
    if _is_card(value):
        return {key: item for key, item in value.items() if key in KEEP} | {"expired": True}
    if isinstance(value, dict):
        changed = {key: strip(item) for key, item in value.items()}
        return changed if any(changed[key] is not value[key] for key in value) else value
    if isinstance(value, list):
        changed = [strip(item) for item in value]
        return changed if any(new is not old for new, old in zip(changed, value)) else value
    return value


def expire(db: Session, batch: int = 200) -> int:
    cutoff = trips.now() - LIFETIME
    rows = db.scalars(select(AssistantMessage).where(AssistantMessage.created_at < cutoff, AssistantMessage.role == "assistant")
                      .order_by(AssistantMessage.created_at).limit(batch * 5)).all()
    count = 0
    for row in rows:
        content = strip(row.content)
        if content is not row.content:
            row.content = content
            count += 1
            if count >= batch:
                break
    db.commit()
    return count
