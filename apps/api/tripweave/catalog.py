from datetime import date, timedelta

from .schemas import ActivityView, PlaceView, SamplePlace, TripView

SAMPLE_TRIP = {
    "name": "Four days in Chengdu",
    "destinations": ["Chengdu, China"],
    "start_date": date(2027, 4, 12),
    "end_date": date(2027, 4, 15),
    "timezone": "Asia/Shanghai",
}

CATALOG = {
    place.id: place
    for place in [
        SamplePlace(id="pandas", name="Chengdu Panda Base", category="Nature", latitude=30.7377, longitude=104.1455, duration_minutes=150),
        SamplePlace(id="wenshu", name="Wenshu Monastery", category="Culture", latitude=30.6789, longitude=104.0739, duration_minutes=75),
        SamplePlace(id="anshun", name="Anshun Bridge", category="Sightseeing", latitude=30.6441, longitude=104.0834, duration_minutes=45),
        SamplePlace(id="park", name="People’s Park", category="Nature", latitude=30.6585, longitude=104.0523, duration_minutes=90),
        SamplePlace(id="jinli", name="Jinli Ancient Street", category="Food", latitude=30.6458, longitude=104.0506, duration_minutes=90),
        SamplePlace(id="show", name="Sichuan Opera", category="Culture", latitude=30.6584, longitude=104.0397, duration_minutes=90),
    ]
}
EXAMPLE = [
    ("pandas", 0, "09:00", False, "Leave the morning open for the panda enclosures."),
    ("wenshu", 0, "13:30", False, "Allow time for the temple courtyards."),
    ("anshun", 0, "17:00", False, "Walk along the river before dinner."),
    ("park", 1, "10:00", False, ""),
    ("jinli", 1, "14:00", False, ""),
    ("show", 1, "19:30", True, "Example fixed start. No booking exists."),
]


def sample_trip() -> TripView:
    activities = []
    positions = {}
    for key, offset, start, locked, notes in EXAMPLE:
        entry = CATALOG[key]
        position = positions.get(offset, 0)
        positions[offset] = position + 1
        activities.append(ActivityView(
            id=key, day=SAMPLE_TRIP["start_date"] + timedelta(days=offset), position=position,
            duration_minutes=entry.duration_minutes, start_time=start, locked=locked, notes=notes,
            place=PlaceView(**entry.model_dump(exclude={"id", "duration_minutes"}), source="sample"),
        ))
    return TripView(
        **SAMPLE_TRIP, id="sample", revision=1, sample=True, archived=False,
        role="viewer", activities=activities,
    )
