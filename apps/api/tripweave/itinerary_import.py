import csv
import io
from collections import defaultdict
from datetime import date, time
from typing import Annotated, Literal
from uuid import UUID, uuid5

from fastapi import HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy.orm import Session

from . import evidence, trips
from .feasibility import Result, Stop, validate
from .models import Activity, Place, PlanProposal, Trip
from .schemas import Name, Revision


ImportFormat = Literal["tsv", "csv"]


class ImportRequest(Revision):
    format: ImportFormat = "tsv"
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=6000)]


class ImportRow(BaseModel):
    day: date
    start_time: time | None
    duration_minutes: int = Field(ge=1, le=1440)
    name: Name
    locked: bool = False

    @model_validator(mode="after")
    def check_start(self):
        if self.start_time is None and self.locked:
            raise ValueError("Fixed visits need a start time.")
        return self


class ImportPreview(BaseModel):
    id: str | None = None
    rows: list[ImportRow]
    revision: int
    issues: list[str]
    result: Result | None = None


def parse(text: str, allowed: frozenset[date], format: ImportFormat = "tsv") -> tuple[list[ImportRow], list[str]]:
    text = text.removeprefix("\ufeff")
    if format == "csv":
        reader = csv.reader(io.StringIO(text, newline=""), strict=True)
        try:
            lines = [(reader.line_num, fields) for fields in reader if any(field.strip() for field in fields)]
        except csv.Error:
            return [], [f"Line {reader.line_num}: check the comma-separated fields and quotation marks."]
        if lines and [field.strip().casefold() for field in lines[0][1]] in (
            ["date", "start_time", "duration_minutes", "place"],
            ["date", "start_time", "duration_minutes", "place", "fixed"],
        ):
            lines = lines[1:]
    else:
        lines = [(index, line.split("\t")) for index, line in enumerate(text.splitlines(), 1) if line.strip()]
    if not 1 <= len(lines) <= 40:
        return [], ["Paste between 1 and 40 itinerary rows."]
    rows, issues = [], []
    seen = set()
    for index, fields in lines:
        try:
            raw_day, raw_time, raw_minutes, name = (value.strip() for value in fields[:4])
            if len(fields) not in (4, 5):
                raise ValueError()
            flag = fields[4].strip().casefold() if len(fields) == 5 else ""
            if len(fields) == 5 and flag not in ({"", "fixed"} if format == "csv" else {"fixed"}):
                raise ValueError()
            day = date.fromisoformat(raw_day)
            if day.isoformat() != raw_day or day not in allowed:
                issues.append(f"Line {index}: choose a date within this trip.")
                continue
            start = None if raw_time == "-" else time.fromisoformat(raw_time)
            if start is not None and (len(raw_time) != 5 or start.isoformat(timespec="minutes") != raw_time):
                raise ValueError()
            row = ImportRow(day=day, start_time=start, duration_minutes=int(raw_minutes), name=name, locked=flag == "fixed")
            key = (row.day, row.start_time, row.name.casefold())
            if key in seen:
                issues.append(f"Line {index}: duplicate visit in the pasted itinerary.")
                continue
            seen.add(key)
            rows.append(row)
        except ValueError:
            issues.append(f"Line {index}: use date, start time or dash, duration in minutes, and a place name. Add fixed only to timed rows.")
    return rows, issues


def _validate(plan: evidence.PlanningSnapshot, rows: list[ImportRow]) -> Result:
    by_day = defaultdict(list)
    for stop in plan.stops:
        by_day[stop.day].append(stop)
    for index, row in enumerate(rows):
        key = f"import-{index}"
        by_day[row.day].append(Stop(key, key, row.day, row.start_time, row.duration_minutes))
    # The import appends visits to each saved day. A reversed timed order needs a separate timeline edit.
    merged = tuple(stop for day in sorted(by_day) for stop in by_day[day])
    return validate(merged, plan.zone, **plan.options())


def preview(db: Session, trip: Trip, actor: str, data: ImportRequest) -> ImportPreview:
    if trip.revision != data.revision or trip.archived:
        raise HTTPException(409, "Trip changed or is archived. Reload before previewing imports.")
    plan = evidence.snapshot(db, trip)
    rows, issues = parse(data.text, plan.rules.allowed_dates or frozenset(), data.format)
    result = _validate(plan, rows) if rows and not issues else None
    view = ImportPreview(rows=rows, issues=issues, result=result, revision=trip.revision)
    if result and result.status != "infeasible":
        proposal = PlanProposal(trip_id=trip.id, actor_id=actor, base_revision=trip.revision,
                                recorded_at=trips.now(), changes=[],
                                import_rows=[row.model_dump(mode="json") for row in rows])
        db.add(proposal)
        db.flush()
        view.id = proposal.id
        db.commit()
    return view


def _id(proposal: PlanProposal, index: int) -> str:
    return str(uuid5(UUID(proposal.id), f"import-{index}"))


def apply(db: Session, trip: Trip, actor: str, proposal: PlanProposal, revision: int):
    if proposal.actor_id != actor:
        raise HTTPException(404, "Schedule proposal not found.")
    plan = evidence.snapshot(db, trip)
    rows = [ImportRow.model_validate(row) for row in proposal.import_rows]
    if _validate(plan, rows).status == "infeasible":
        raise HTTPException(409, "The import is no longer feasible. Review it again.")
    trips.bump(db, trip, revision, actor, "proposal.applied")
    positions = defaultdict(int)
    for activity in plan.rows:
        positions[activity.day] = max(positions[activity.day], activity.position + 1)
    for index, row in enumerate(rows):
        place = trips.save_place(db, trip.id, {"name": row.name, "category": "Other"}, "manual")
        db.add(Activity(id=_id(proposal, index), trip_id=trip.id, place_id=place.id, day=row.day,
                        position=positions[row.day], start_time=row.start_time, locked=row.locked,
                        duration_minutes=row.duration_minutes))
        positions[row.day] += 1


def undo(db: Session, trip: Trip, actor: str, proposal: PlanProposal):
    if proposal.actor_id != actor:
        raise HTTPException(404, "Schedule proposal not found.")
    places = []
    for index, _ in enumerate(proposal.import_rows):
        row = trips.get_activity(db, trip.id, _id(proposal, index))
        places.append(row.place_id)
        db.delete(row)
    db.flush()
    for identity in places:
        db.delete(db.get(Place, identity))
