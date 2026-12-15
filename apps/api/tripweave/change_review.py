"""How big an AI change was, and what it did to each day, so a disruptive one is shown for review in plain terms.

Filling empty days is never disruptive: nothing the traveller had is touched. Changing what was already planned is: removing
several stops, moving several, reworking more than one planned day or touching the hotel. The review lists what was
added, removed and moved per day, and which locked bookings stayed as they were."""

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Activity, Place

MAJOR_REMOVED = 2
MAJOR_MOVED = 3
MAJOR_DAYS = 2


def snapshot(db: Session, trip_id: str) -> dict[str, dict]:
    """Every stop of the trip by activity id: what a review compares."""
    rows = db.execute(select(Activity, Place).join(Place, Place.id == Activity.place_id).where(Activity.trip_id == trip_id)).all()
    return {activity.id: {"name": place.name, "category": place.category, "day": activity.day.isoformat(),
                          "start": activity.start_time.strftime("%H:%M") if activity.start_time else None,
                          "minutes": activity.duration_minutes, "notes": activity.notes,
                          "locked": activity.locked, "lat": place.latitude, "lon": place.longitude, "position": activity.position}
            for activity, place in rows}


def review(before: dict[str, dict], after: dict[str, dict], dates: list[date]) -> dict | None:
    """{"size": "small"|"major", "reasons": [...], "days": [...]} or None when nothing changed."""
    number = {day.isoformat(): index + 1 for index, day in enumerate(dates)}
    planned_before = {stop["day"] for stop in before.values()}
    days: dict[str, dict] = {}

    def entry(day: str) -> dict:
        return days.setdefault(day, {"day": number.get(day), "date": day, "added": [], "removed": [], "moved": [], "kept_locked": [], "departed": [], "edited": []})

    # Inserting or deleting a stop shifts positions without reordering the remaining stops.
    shared = {key for key in before.keys() & after.keys() if before[key]["day"] == after[key]["day"]}
    def ranks(plan):
        ordered = sorted(shared, key=lambda key: (plan[key]["day"], plan[key].get("position", 0), key))
        return {key: index for index, key in enumerate(ordered)}

    old_rank, new_rank = ranks(before), ranks(after)
    for key, stop in after.items():
        if key not in before:
            entry(stop["day"])["added"].append({"id": key, "name": stop["name"], "start": stop["start"], "lat": stop["lat"], "lon": stop["lon"]})
    for key, stop in before.items():
        if key not in after:
            entry(stop["day"])["removed"].append({"id": key, "name": stop["name"], "start": stop["start"]})
        elif (after[key]["day"], after[key]["start"]) != (stop["day"], stop["start"]):
            moved = {"name": stop["name"], "from_day": number.get(stop["day"]), "from": stop["start"],
                     "to_day": number.get(after[key]["day"]), "to": after[key]["start"]}
            entry(after[key]["day"])["moved"].append(moved)
            if stop["day"] != after[key]["day"]:
                entry(stop["day"])["departed"].append(moved)
        if key in after:
            edits = []
            if stop.get("minutes") != after[key].get("minutes"):
                edits.append(f'{stop.get("minutes")} → {after[key].get("minutes")} min')
            if stop.get("notes") != after[key].get("notes"):
                edits.append("Notes changed")
            if key in shared and old_rank[key] != new_rank[key] and stop["start"] == after[key]["start"]:
                edits.append(f'Stop {stop["position"] + 1} → {after[key]["position"] + 1}')
            if edits:
                entry(after[key]["day"])["edited"].append({"id": key, "name": stop["name"], "details": edits})
    if not days:
        return None
    # The day as it would be, in order, so the page can draw the proposed route before the change is applied.
    for day, item in days.items():
        ordered = sorted(((key, stop) for key, stop in after.items() if stop["day"] == day),
                         key=lambda pair: (pair[1].get("position", 0), pair[1]["start"] or ""))
        item["proposed"] = [{"id": key, "name": stop["name"], "start": stop["start"], "lat": stop["lat"],
                             "lon": stop["lon"], "category": stop["category"], "minutes": stop.get("minutes")}
                            for key, stop in ordered]
    for key, stop in before.items():
        if stop["locked"] and stop["day"] in days and key in after and after[key]["start"] == stop["start"]:
            days[stop["day"]]["kept_locked"].append(stop["name"])
    removed = sum(len(item["removed"]) for item in days.values())
    moved = sum(len(item["moved"]) for item in days.values())
    reworked = [day for day, item in days.items() if day in planned_before and (item["removed"] or item["moved"] or item["departed"] or item["edited"])]
    stays = [stop for stop in before.values() if stop["category"] == "Stay" and stop["day"] in days] and any(
        key not in after for key, stop in before.items() if stop["category"] == "Stay")
    reasons = []
    if removed >= MAJOR_REMOVED:
        reasons.append(f"{removed} stops removed")
    if moved >= MAJOR_MOVED:
        reasons.append(f"{moved} stops moved")
    if len(reworked) >= MAJOR_DAYS:
        reasons.append(f"{len(reworked)} planned days changed")
    if stays:
        reasons.append("the place to stay changed")
    return {"size": "major" if reasons else "small", "reasons": reasons,
            "days": sorted(days.values(), key=lambda item: item["date"])}
