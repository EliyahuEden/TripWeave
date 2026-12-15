"""A trip's stops as an iCalendar file (RFC 5545), so they can be added to any calendar app."""

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import trips
from .models import Activity, Place, Trip


def filename(trip: Trip) -> str:
    slug = "-".join("".join(c if c.isascii() and c.isalnum() else " " for c in trip.name.casefold()).split())
    return f"{slug[:60] or 'trip'}.ics"


def _text(value: str) -> str:
    return value.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\\n").replace("\n", "\\n")


def _fold(line: str) -> list[str]:
    """Lines longer than 75 bytes go on in a next line that starts with a space, never splitting a character."""
    folded, current = [], ""
    for char in line:
        if len((current + char).encode()) > 75:
            folded.append(current)
            current = " "
        current += char
    return [*folded, current]


def _stamp(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


def build(db: Session, trip: Trip, now: datetime) -> str:
    zones = trips.stage_zones(trip.stages)
    rows = db.execute(select(Activity, Place).join(Place, Place.id == Activity.place_id)
                      .where(Activity.trip_id == trip.id).order_by(Activity.day, Activity.position)).all()
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TripWeave//Trip calendar//EN", "CALSCALE:GREGORIAN",
             "METHOD:PUBLISH", f"X-WR-CALNAME:{_text(trip.name)}"]
    for activity, place in rows:
        lines += ["BEGIN:VEVENT", f"UID:{activity.id}@tripweave", f"DTSTAMP:{_stamp(now)}", f"SUMMARY:{_text(place.name)}"]
        if activity.start_time is not None:
            zone = ZoneInfo(zones.get(activity.day) or trip.timezone or "UTC")
            start = datetime.combine(activity.day, activity.start_time, zone)
            lines += [f"DTSTART:{_stamp(start)}", f"DTEND:{_stamp(start + timedelta(minutes=activity.duration_minutes or 60))}"]
        else:
            day: date = activity.day
            lines += [f"DTSTART;VALUE=DATE:{day:%Y%m%d}", f"DTEND;VALUE=DATE:{day + timedelta(days=1):%Y%m%d}"]
        if place.latitude is not None and place.longitude is not None:
            lines.append(f"GEO:{place.latitude:.6f};{place.longitude:.6f}")
        if activity.notes:
            lines.append(f"DESCRIPTION:{_text(activity.notes)}")
        lines += [f"CATEGORIES:{_text(place.category)}", "END:VEVENT"]
    lines.append("END:VCALENDAR")
    return "\r\n".join(folded for line in lines for folded in _fold(line)) + "\r\n"
