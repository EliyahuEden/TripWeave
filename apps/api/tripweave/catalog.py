from datetime import date, timedelta

from .schemas import ActivityView, PlaceView, SamplePlace, TripView

SAMPLE_TRIP = {
    "name": "Four days in Chengdu",
    "destinations": ["Chengdu, China"],
    "start_date": date(2027, 4, 12),
    "end_date": date(2027, 4, 15),
    "timezone": "Asia/Shanghai",
}

LISBON_TRIP = {
    "name": "Two days in Lisbon",
    "destinations": ["Lisbon, Portugal"],
    "start_date": date(2027, 5, 10),
    "end_date": date(2027, 5, 11),
    "timezone": "Europe/Lisbon",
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
        SamplePlace(id="lisbon-tower", name="Belém Tower", category="Sightseeing", latitude=38.69139, longitude=-9.21583, duration_minutes=45),
        SamplePlace(id="lisbon-monastery", name="Jerónimos Monastery", category="Culture", latitude=38.69785, longitude=-9.20560, duration_minutes=90),
        SamplePlace(id="lisbon-garden", name="Jardim da Torre de Belém", category="Nature", latitude=38.69277, longitude=-9.21567, duration_minutes=35),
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


LISBON_EXAMPLE = [
    ("lisbon-tower", 0, None, False, "Sample visit duration. Confirm access before traveling."),
    ("lisbon-monastery", 0, None, False, ""),
    ("lisbon-garden", 1, None, False, ""),
]


def sample_trip(city: str = "chengdu") -> TripView:
    spec = LISBON_TRIP if city == "lisbon" else SAMPLE_TRIP
    stops = LISBON_EXAMPLE if city == "lisbon" else EXAMPLE
    activities = []
    positions = {}
    for key, offset, start, locked, notes in stops:
        entry = CATALOG[key]
        position = positions.get(offset, 0)
        positions[offset] = position + 1
        activities.append(ActivityView(
            id=key, day=spec["start_date"] + timedelta(days=offset), position=position,
            duration_minutes=entry.duration_minutes, start_time=start, locked=locked, notes=notes,
            place=PlaceView(**entry.model_dump(exclude={"id", "duration_minutes"}), source="sample"),
        ))
    return TripView(
        **spec, id="sample-lisbon" if city == "lisbon" else "sample", revision=1, sample=True, archived=False,
        role="viewer", activities=activities,
    )
