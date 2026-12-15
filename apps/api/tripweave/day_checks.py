"""Rules about when a place is worth visiting and how a day is balanced, used to check what the assistant saves.

The assistant plans from prompts, and a prompt is only a request. These checks read what was really saved and tell
the model what is wrong, so it can fix the day before moving on. They use only what the trip already knows (names,
categories, times, ratings from search results) and the computed sunset; they never state facts about a place.
"""

import math
import re
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from . import planning_style

NIGHT_PLACE = re.compile(
    r"\b(kabukich[oō]|golden gai|yokoch[oō]|night market|nightlife|izakaya (alley|street|lane)|jazz|live music|karaoke|"
    r"cocktail|speakeasy|rooftop bar|illumination|light-?up|night view)\b", re.IGNORECASE)
# A bar or pub is the evening out, not another meal.
DRINKS = re.compile(r"\b(pubs?|bars?|brewery|taproom|cocktails?|speakeasy|lounge|wine bar|beer (hall|garden)|nonbei)\b", re.IGNORECASE)
# Observation decks and lookouts: worth the ticket near sunset, not at opening time.
VIEW_DECK = re.compile(
    r"\b(observation|observatory|skytree|sky ?deck|view ?deck|viewpoint|lookout|rooftop|panoram\w*|shibuya sky|tokyo tower|"
    r"tocho|metropolitan government|city view|sky (view|lobby|room|lounge|walk|garden)|sky ?tree|s view)\b", re.IGNORECASE)
# A shop, café or street at the foot of a landmark is not the landmark.
NOT_THE_VIEW = re.compile(r"\b(foot ?town|plaza|shop|shops|store|cafe|café|restaurant|souvenir|town)\b", re.IGNORECASE)
CORRIDOR = re.compile(r"\b(foot ?town|subnade|corridor( street)?|underground (mall|shops?|arcade)|station (building|shops?|mall)|tower plaza|"
                      r"souvenir shop|duty[- ]free)\b", re.IGNORECASE)
# A mall or a single shop is not "a shopping district", whatever its category says.
MALL = re.compile(r"\b(mall|lumine|parco|marui|station|building|plaza|outlet|t-?site|hills|midtown|shopping center|centre|center)\b",
                  re.IGNORECASE)
# A bookable tour or class is an activity to arrange, not a place to be at a time.
TOUR = re.compile(r"\b(tours?|classes|class|workshops?|cruises?|rentals?|experiences?)\b", re.IGNORECASE)
# A part of a bigger place that is already a stop, or a street named for the one beside it: not a visit of its own.
SUB_PLACE = re.compile(r"\b(corridor|central) street\b|\b\d{1,2}f\b|\b\d+ plaza\b|\b(south|north|east|west) (gate|exit|entrance)\b|"
                       r"\b(entrance|exit)\s*$", re.IGNORECASE)  # a way in or out is never the visit itself
ENTRANCE = re.compile(r"\b(gate|approach|entrance|torii|statue)\b", re.IGNORECASE)
# Places that commonly sell timed tickets. The note only tells the traveller to check; it states no rule.
TICKETED = re.compile(
    r"\b(teamlab|ghibli museum|shibuya sky|vatican museums?|sagrada|alhambra|uffizi|colosseum|louvre|anne frank|"
    r"galleria borghese|park g[uü]ell|last supper|tokyo skytree|eiffel tower)\b", re.IGNORECASE)

MIN_REVIEWS, MIN_RATING = 300, 4.0          # a sight with fewer ratings than this says too little about itself
MIN_FOOD_REVIEWS = 150
# A photo stop or a one-off installation: not a reason to cross town, and a poor filler.
PHOTO_OP = re.compile(r"\b(3d|mascot|selfie|photo ?(spot|op)|billboard|installation|giant (cat|dog|statue|screen|bear))\b", re.IGNORECASE)
# A booked group event, not a place to walk to: it has its own meeting time and price.
BOOKED_EVENT = re.compile(r"\b(pub|bar|club|booze|party) (crawl|cruise|bus)\b|\bcrawl\b", re.IGNORECASE)
EARLIEST_NIGHT = 17 * 60                    # night places are not worth visiting before this, however late the sunset
DAY_ENDS_BY = 20 * 60 + 30                  # a full day runs past dinner: its last stop ends no earlier than this
RELAXED_DAY_ENDS_BY = 19 * 60 + 30
SAME_VISIT_METERS = 500


def minutes(clock: str | None) -> int | None:
    if not clock:
        return None
    hours, mins = map(int, clock.split(":")[:2])
    return hours * 60 + mins


def clock(total: int) -> str:
    return f"{total // 60:02d}:{total % 60:02d}"


def sunset(latitude: float, longitude: float, day: date, zone: str | None) -> str | None:
    """Local sunset as HH:MM (NOAA's general solar calculation, good to a few minutes). None where the sun doesn't set."""
    return _sun(latitude, longitude, day, zone, rising=False)


def sunrise(latitude: float, longitude: float, day: date, zone: str | None) -> str | None:
    """Local sunrise as HH:MM, as `sunset`. None where the sun doesn't rise or set that day."""
    return _sun(latitude, longitude, day, zone, rising=True)


def _sun(latitude: float, longitude: float, day: date, zone: str | None, *, rising: bool) -> str | None:
    try:
        tz = ZoneInfo(zone) if zone else None
        n = day.timetuple().tm_yday
        gamma = 2 * math.pi / 365 * (n - 1)
        equation = 229.18 * (0.000075 + 0.001868 * math.cos(gamma) - 0.032077 * math.sin(gamma)
                             - 0.014615 * math.cos(2 * gamma) - 0.040849 * math.sin(2 * gamma))
        declination = (0.006918 - 0.399912 * math.cos(gamma) + 0.070257 * math.sin(gamma) - 0.006758 * math.cos(2 * gamma)
                       + 0.000907 * math.sin(2 * gamma) - 0.002697 * math.cos(3 * gamma) + 0.00148 * math.sin(3 * gamma))
        lat = math.radians(latitude)
        cosine = math.cos(math.radians(90.833)) / (math.cos(lat) * math.cos(declination)) - math.tan(lat) * math.tan(declination)
        if not -1 <= cosine <= 1:
            return None
        hour_angle = math.degrees(math.acos(cosine))
        utc_minutes = 720 - 4 * (longitude + (hour_angle if rising else -hour_angle)) - equation
        moment = datetime(day.year, day.month, day.day) + timedelta(minutes=utc_minutes)
        local = moment.replace(tzinfo=ZoneInfo("UTC")).astimezone(tz) if tz else moment
        return f"{local.hour:02d}:{local.minute:02d}"
    except (ValueError, OverflowError, KeyError):
        return None


def is_view_deck(name: str) -> bool:
    return bool(VIEW_DECK.search(name)) and not NOT_THE_VIEW.search(name)


def time_checks(days: list[dict], touched: set) -> list[str]:
    """Places on the wrong side of the clock: night streets in daylight, observation decks at opening time."""
    found = []
    for day in days:
        if day["day"] not in touched:
            continue
        dusk = minutes(day.get("sunset"))
        for stop in day["stops"]:
            start = minutes(stop["start_time"])
            if start is None or stop["category"] in ("Food", "Stay"):
                continue
            name = stop["name"]
            if NIGHT_PLACE.search(name) and start < max(dusk or 0, EARLIEST_NIGHT):
                found.append(f"Day {day['day']}: {name} comes alive after dark but is at {stop['start_time']}; move it after dinner "
                             f"(from about {clock(max(dusk or 0, EARLIEST_NIGHT) + 60)})")
            elif is_view_deck(name):
                low, high = (dusk - 150, dusk + 90) if dusk else (14 * 60 + 30, 21 * 60)
                if not low <= start <= high:
                    found.append(f"Day {day['day']}: {name} is at {stop['start_time']}; a view is best from "
                                 f"{clock(low)} to {clock(high)}"
                                 + (f" (sunset about {day['sunset']})" if dusk else "") + ", so move it there")
    return found


def day_end(day: dict) -> int | None:
    """When the last visit of a day ends (hotel stops don't count), or None for a day with nothing timed."""
    ends = [minutes(stop["start_time"]) + (stop["duration_minutes"] or 0) for stop in day["stops"]
            if stop["start_time"] and stop["category"] != "Stay"]
    return max(ends) if ends else None


def hotel_last(days: list[dict], touched: set) -> list[str]:
    """A hotel stop is where the day ends. One saved before the evening's stops reads as a hotel visit mid-day."""
    found = []
    for day in days:
        if day["day"] not in touched:
            continue
        stays = [stop for stop in day["stops"] if stop["category"] == "Stay" and stop["start_time"]]
        visits = [minutes(stop["start_time"]) for stop in day["stops"] if stop["category"] != "Stay" and stop["start_time"]]
        for stay in stays:
            if visits and minutes(stay["start_time"]) <= max(visits):
                found.append(f"Day {day['day']}: {stay['name']} is at {stay['start_time']} but other stops come after it; "
                             f"move it to 22:00 (30 minutes) so it is the last stop")
    return found


def balance_checks(days: list[dict], touched: set) -> list[str]:
    """A day of shops: more than two shopping stops, or a full day with fewer than three real sights."""
    found = []
    for day in days:
        if day["day"] not in touched:
            continue
        shops = [stop for stop in day["stops"] if stop["category"] == "Shopping"]
        sights = [stop for stop in day["stops"] if stop["category"] in ("Sightseeing", "Culture", "Nature")]
        wanted = rules(day)
        if wanted["max_shops"] is not None and len(shops) > wanted["max_shops"]:
            found.append(f"Day {day['day']} has {len(shops)} shopping stops ({', '.join(s['name'] for s in shops[:3])}); keep two "
                         f"and use the time for a sight from the trip outline")
        elif len(day["stops"]) >= 5 and len(sights) < wanted["min_sights"]:
            found.append(f"Day {day['day']} has only {len(sights)} sights besides food and shops; add the sights planned for it")
    return found


def early_finish(days: list[dict], relaxed: bool) -> list[str]:
    """Full days that stop before the evening has begun."""
    found = []
    for day in days:
        evening = rules(day, relaxed)["evening"]
        if evening == "free":
            continue  # the traveller wants this evening to themselves
        limit = DAY_ENDS_BY if evening == "after_dinner" else RELAXED_DAY_ENDS_BY
        visits = [stop for stop in day["stops"] if stop["category"] != "Stay"]
        end = day_end(day)
        if len(visits) >= 4 and end is not None and end < limit:
            found.append(f"Day {day['day']} ends at {clock(end)}, before the evening has started: add a stop after dinner "
                         f"(a night view, an illuminated sight, an izakaya street, a show or a night market) until about "
                         f"{clock(limit + 60)}" if evening == "after_dinner" else
                         f"Day {day['day']} ends at {clock(end)}: end it with dinner (about 18:30-19:30)")
    return found


LATE_START = 10 * 60 + 30
BIG_GAP = 120


def _timed(day: dict) -> list[dict]:
    return sorted((stop for stop in day["stops"] if stop["start_time"] and stop["category"] != "Stay"),
                  key=lambda stop: stop["start_time"])


def rules(day: dict, relaxed: bool = False) -> dict:
    """The day's soft rules after the traveller's wishes (`planning_style.day_rules`), or the defaults when none were given."""
    return day.get("plan_rules") or planning_style.day_rules(planning_style.Style(), weekday=day.get("weekday", ""),
                                                             number=day.get("day", 1), count=day.get("day", 1),
                                                             pace="relaxed" if relaxed else "")


PART_HOURS = {"morning": (0, 12 * 60), "afternoon": (13 * 60 + 30, 18 * 60), "evening": (18 * 60, 24 * 60)}


def wish_checks(days: list[dict], touched: set) -> list[str]:
    """Stops that go against what the traveller asked of that day: a kind they said no to, or a part they keep free."""
    found = []
    for day in days:
        if day["day"] not in touched:
            continue
        wanted = rules(day)
        for stop in day["stops"]:
            if stop.get("locked") or stop["category"] == "Stay":
                continue
            named = planning_style.mentions(stop["name"], tuple(wanted.get("skip_places") or ()))
            if named:
                found.append(f"Day {day['day']}: the traveller asked to leave out {named}, but {stop['name']} is planned; replace it or remove it")
                continue
            kind = planning_style.avoided(stop, wanted["avoid"])
            if kind:
                found.append(f"Day {day['day']}: the traveller asked for no {kind} that day, but {stop['name']} is planned; "
                             f"replace it with something that fits {' and '.join(wanted['focus']) or 'the day'} or remove it")
                continue
            start = minutes(stop["start_time"])
            for part in wanted["keep_free"]:
                low, high = PART_HOURS[part]
                if start is not None and low <= start < high:
                    found.append(f"Day {day['day']}: the traveller keeps the {part} free, but {stop['name']} starts at "
                                 f"{stop['start_time']}; move it out of the {part} or remove it")
                    break
    return found


def gaps(day: dict, longer_than: int = BIG_GAP) -> list[dict]:
    """Free stretches between a day's timed stops: {before, after, start, length} with start in minutes since midnight."""
    timed = _timed(day)
    found = []
    for before, after in zip(timed, timed[1:]):
        start = minutes(before["start_time"]) + (before["duration_minutes"] or 0)
        length = minutes(after["start_time"]) - start
        if length > longer_than:
            found.append({"before": before, "after": after, "start": start, "length": length})
    return found


def late_start(day: dict) -> dict | None:
    """The first stop of a full day that starts after the morning is over, or None."""
    timed = _timed(day)
    return timed[0] if len(timed) >= 4 and minutes(timed[0]["start_time"]) > first_stop_by(day) else None


def first_stop_by(day: dict) -> int:
    """The latest a full day's first stop should start: later for late mornings, a slow day or a morning kept free."""
    return max(LATE_START, minutes(rules(day)["start"]) + 60)


LATE_ENDS = 22 * 60 + 15


def late_finish(days: list[dict]) -> list[str]:
    """Days that run on past about 22:00, which is a long day for the traveller and leaves no time for the hotel."""
    found = []
    for day in days:
        end = day_end(day)
        if end is not None and end > LATE_ENDS:
            last = max((s for s in day["stops"] if s["start_time"] and s["category"] != "Stay"), key=lambda s: s["start_time"])
            found.append(f"Day {day['day']} runs until {clock(end)}: drop {last['name']} or move it earlier so the day ends by about 22:00")
    return found


def holes(days: list[dict]) -> list[str]:
    """In a full day: a morning with nothing in it, or more than two hours with nothing planned."""
    found = []
    for day in days:
        timed = _timed(day)
        if len(timed) < 4:
            continue
        if late_start(day):
            found.append(f"Day {day['day']} starts with {timed[0]['name']} at {timed[0]['start_time']}; add a sight in the morning "
                         f"before it")
        if not rules(day)["fill_gaps"]:
            continue  # the traveller asked for free time or a slow day: a long break is the plan, not a hole
        found += [f"Day {day['day']} has {gap['length'] // 60} h {gap['length'] % 60:02d} min with nothing between "
                  f"{gap['before']['name']} and {gap['after']['name']}; add a sight or a stroll nearby" for gap in gaps(day)]
    return found


def deck_cap(day_count: int) -> int:
    return max(2, math.ceil(day_count / 3))


def deck_checks(days: list[dict], touched: set) -> list[str]:
    """Too many observation decks in one trip: after the cap, each one on a day just saved is reported."""
    decks = [(day["day"], stop["name"]) for day in days for stop in sorted(day["stops"], key=lambda s: s["start_time"] or "")
             if stop["category"] not in ("Food", "Stay") and is_view_deck(stop["name"])]
    cap = deck_cap(len(days))
    names = ", ".join(name for _, name in decks[:cap])
    return [f"Day {number}: {name} is observation deck {index + 1} of this trip (already {names}); choose a different kind of view "
            f"(a hill shrine, a garden, a riverside walk, a rooftop café) and keep decks to {cap}"
            for index, (number, name) in enumerate(decks) if index >= cap and number in touched]


def weak_stop(name: str, card: dict, min_reviews: int | None = None) -> str | None:
    """Why a place from search results is a poor use of time, from its own rating and review count."""
    rating, count, category = card.get("rating"), card.get("rating_count"), card.get("category")
    if category in ("Stay", "Airport", "Train station"):
        return None
    if category != "Food" and CORRIDOR.search(name):
        return f"{name} is a shopping corridor, not a sight; skip it unless the traveller asked for it"
    if category != "Food" and SUB_PLACE.search(name):
        return f"{name} is part of a bigger place or a street beside one that is already a stop; skip it"
    if BOOKED_EVENT.search(name):
        return f"{name} is a booked group event, not a place to visit; skip it"
    if category != "Food" and PHOTO_OP.search(name):
        return f"{name} is a photo stop, not a sight worth planning a stop around; skip it"
    if rating is None or count is None:
        return None
    floor = MIN_FOOD_REVIEWS if category == "Food" else (min_reviews or MIN_REVIEWS)
    if count < floor or rating < MIN_RATING:
        return f"{name} has {rating:.1f} from {count:,} ratings, too few or too low to recommend; pick a better-known place"
    return None


def _meters(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat = math.radians((a[0] + b[0]) / 2)
    return math.hypot((a[0] - b[0]) * 111_320, (a[1] - b[1]) * 111_320 * math.cos(lat))


meters = _meters


def same_visit(places: list[dict]) -> list[str]:
    """A gate, entrance or statue saved as its own stop beside the sight it belongs to."""
    found = []
    seen = [place for place in places if place.get("category") not in ("Food", "Stay")
            and place.get("latitude") is not None and place.get("longitude") is not None]
    for index, small in enumerate(seen):
        if not ENTRANCE.search(small["name"]):
            continue
        for other in seen[:index] + seen[index + 1:]:
            if _meters((small["latitude"], small["longitude"]), (other["latitude"], other["longitude"])) <= SAME_VISIT_METERS:
                found.append(f"{small['name']} is next to {other['name']}: count it as part of that visit instead of a separate "
                             f"stop, and use the time for another sight")
                break
    return found


NIGHT_NOTE = re.compile(r"\b(after[- ]dark|at night|night[- ]?time|nightlife|illuminated|lit up|evening|sunset)\b", re.IGNORECASE)
MORNING_NOTE = re.compile(r"\b(morning|breakfast|sunrise|start early|early start|first thing)\b", re.IGNORECASE)
AFTERNOON_NOTE = re.compile(r"\bafternoon\b", re.IGNORECASE)


def note_fits_time(note: str, minutes: int) -> bool:
    """False when a stop's tip is about another time of day than the one it was given ("after-dark stroll" at 12:05)."""
    if NIGHT_NOTE.search(note) and minutes < 15 * 60 + 30:
        return False
    if MORNING_NOTE.search(note) and minutes >= 14 * 60:
        return False
    return not (AFTERNOON_NOTE.search(note) and (minutes < 11 * 60 or minutes >= 19 * 60))


DINNER_NOTE = re.compile(r"\b(dinner|supper)\b", re.IGNORECASE)
LUNCH_NOTE = re.compile(r"\blunch\b", re.IGNORECASE)
SQUARE = re.compile(r"\b(piazza|piazzale|plaza|square|platz|place|plein)\b", re.IGNORECASE)


# One visit made of several named sights: a castle with its cathedral, a museum with its famous room.
COMPLEXES = tuple(re.compile(pattern, re.IGNORECASE) for pattern in (
    r"prague castle|st\.? vitus|golden lane|old royal palace|st\.? george'?s? basilica|hradčany|hradcany",
    r"vatican|sistine|st\.? peter'?s|raphael rooms|saint peter'?s",
    r"alhambra|generalife|nasrid|alcazaba",
    r"forbidden city|palace museum|jingshan",
    r"acropolis|parthenon|erechtheion",
    r"louvre|tuileries",
    r"versailles",
    r"topkap[iı]|hagia irene",
    r"sagrada fam[ií]lia",
    r"belvedere",
    r"sch[oö]nbrunn|gloriette|imperial carriage|palm house",
    r"hofburg|heldenplatz|burggarten|imperial palace",
))
# A district named in two stops is one visit to that district.
DISTRICT = re.compile(r"\b(chinatown|little italy|old town|latin quarter|jewish quarter|gothic quarter|medina)\b", re.IGNORECASE)


def same_complex(a: dict, b: dict) -> bool:
    """Two stops of one castle, palace or district within 1 km: the second is not another visit."""
    if any(place.get("latitude") is None or place.get("longitude") is None for place in (a, b)):
        return False
    if any(place.get("category") in ("Food", "Stay") for place in (a, b)):
        return False
    if _meters((a["latitude"], a["longitude"]), (b["latitude"], b["longitude"])) > 1000:
        return False
    if any(pattern.search(a["name"]) and pattern.search(b["name"]) for pattern in COMPLEXES):
        return True
    first, second = DISTRICT.search(a["name"]), DISTRICT.search(b["name"])
    return bool(first and second and first.group().casefold() == second.group().casefold())


def _name_key(name: str) -> str:
    """Letters and digits only, so spacing, hyphens and accents do not hide one name inside another."""
    return re.sub(r"[\W_]+", "", planning_style.plain(name))


SAME_NAME_METERS = 5000


def same_landmark(a: dict, b: dict) -> bool:
    """One name inside the other and the two within 700 m: "Tokyo Skytree" and "Tokyo Skytree Town" are one visit."""
    if any(place.get("latitude") is None or place.get("longitude") is None for place in (a, b)):
        return False
    if same_complex(a, b):
        return True
    meters = _meters((a["latitude"], a["longitude"]), (b["latitude"], b["longitude"]))
    # A square beside a landmark is that landmark's setting: "Piazza del Duomo" and the cathedral on it are one visit.
    squares = [bool(SQUARE.search(place["name"])) for place in (a, b)]
    if meters <= 150 and squares.count(True) == 1 and not any(place.get("category") in ("Food", "Stay") for place in (a, b)):
        return True
    short, long = sorted((a, b), key=lambda place: len(_name_key(place["name"])))
    inner, outer = _name_key(short["name"]), _name_key(long["name"])
    if not inner or inner not in outer:
        return False
    # One name on two map entries is one park or one market, even when its entries are some way apart ("another stretch of
    # Yarkon Park"); a food or stay stop can be a chain with branches.
    if inner == outer and len(inner) >= 8 and meters <= SAME_NAME_METERS and not any(place.get("category") in ("Food", "Stay") for place in (a, b)):
        return True
    # A gate or statue carrying its sight's name ("Senso-ji Hozomon Gate") is part of that visit, however short the name.
    if len(inner) >= 5 and ENTRANCE.search(long["name"]):
        return meters <= SAME_VISIT_METERS
    return len(inner) >= 8 and meters <= 700


def book_ahead(names: list[str]) -> list[str]:
    return [f"{name} often sells timed tickets: tell the traveller to check and book ahead" for name in names if TICKETED.search(name)]


# ------------------------------------------------------------------ repairs

BUFFER = 10          # minutes kept free around a stop that is moved
LAST_START = 23 * 60 + 30


def _free_slot(busy: list[tuple[int, int]], length: int, desired: int, low: int, high: int) -> int | None:
    """The start nearest `desired` within [low, high] where `length` minutes fit between the busy intervals."""
    best = None
    for start in range(max(low, 0), min(high, LAST_START) + 1, 5):
        if any(start < end + BUFFER and begin < start + length + BUFFER for begin, end in busy):
            continue
        if best is None or abs(start - desired) < abs(best - desired):
            best = start
    return best


def repairs(day: dict, relaxed: bool = False) -> list[dict]:
    """Moves that put a night street, an observation deck or the hotel at a time that suits it, found by code, not asked.

    Each move is {"activity_id", "start_time", "why"}. Only stops that are clearly at the wrong time are moved, to the free
    slot nearest the right time; a locked stop, or one with no free slot, stays where it is.
    """
    timed = [stop for stop in day["stops"] if stop["start_time"]]
    dusk = minutes(day.get("sunset"))
    moving: dict[str, tuple[dict, int, int, int]] = {}      # activity id -> (stop, desired, low, high)
    meals_end = [minutes(stop["start_time"]) + (stop["duration_minutes"] or 0) for stop in timed
                 if stop["category"] == "Food" and (stop["duration_minutes"] or 0) >= 45 and minutes(stop["start_time"]) >= 17 * 60]
    after_dinner = (max(meals_end) + 15) if meals_end else max(dusk or 0, EARLIEST_NIGHT) + 60
    for stop in timed:
        if stop.get("locked") or stop["category"] == "Stay":
            continue
        start, length = minutes(stop["start_time"]), stop["duration_minutes"] or 60
        if stop["category"] != "Food" and NIGHT_PLACE.search(stop["name"]) and start < max(dusk or 0, EARLIEST_NIGHT):
            moving[stop["activity_id"]] = (stop, max(after_dinner, 19 * 60 + 45), max(after_dinner, 19 * 60), LAST_START - length)
        elif stop["category"] == "Food" and _only(stop, DINNER_NOTE, LUNCH_NOTE) and start < 16 * 60 + 30:
            # A "Czech dinner" tip on a 14:30 stop: the meal is planned as dinner, so it belongs in the evening.
            moving[stop["activity_id"]] = (stop, 18 * 60 + 30, 17 * 60 + 30, 20 * 60 + 30)
        elif stop["category"] == "Food" and _only(stop, LUNCH_NOTE, DINNER_NOTE) and start >= 15 * 60:
            moving[stop["activity_id"]] = (stop, 12 * 60 + 30, 11 * 60 + 30, 14 * 60 + 30)
        elif stop["category"] != "Food" and start >= 19 * 60 + 30 and _daytime_place(stop):
            # A park, castle or museum planned for the night: closed or dark, so it goes to the afternoon.
            moving[stop["activity_id"]] = (stop, 16 * 60 + 30, 10 * 60, 18 * 60)
        elif stop["category"] != "Food" and is_view_deck(stop["name"]):
            low, high = (dusk - 150, dusk + 90) if dusk else (14 * 60 + 30, 21 * 60)
            if not low <= start <= high:
                moving[stop["activity_id"]] = (stop, min(max(dusk - 75, low), high) if dusk else 16 * 60, low, high)
    busy = [(minutes(stop["start_time"]), minutes(stop["start_time"]) + (stop["duration_minutes"] or 0))
            for stop in timed if stop["activity_id"] not in moving and stop["category"] != "Stay"]
    moves = []
    blocked = [PART_HOURS[part] for part in rules(day, relaxed)["keep_free"]]  # a move never lands in a part kept free
    for activity_id, (stop, desired, low, high) in sorted(moving.items(), key=lambda item: item[1][1]):
        length = stop["duration_minutes"] or 60
        slot = _free_slot(busy + blocked, length, desired, low, high)
        shortened = None
        if slot is None and low == 10 * 60 and _daytime_place(stop):
            # A night park that fits nowhere at full length is kept shorter, down to an hour, rather than left in the dark.
            for shorter in (90, 60):
                if shorter < length and (slot := _free_slot(busy + blocked, shorter, desired, low, high)) is not None:
                    shortened, length = shorter, shorter
                    break
        if slot is None or slot == minutes(stop["start_time"]):
            busy.append((minutes(stop["start_time"]), minutes(stop["start_time"]) + length))
            continue
        busy.append((slot, slot + length))
        moves.append({"activity_id": activity_id, "start_time": clock(slot), "why": f"Moved {stop['name']} to {clock(slot)} " + _move_reason(stop)}
                     | ({"duration_minutes": shortened} if shortened else {}))
    ends = [end for _, end in busy]
    for stop in timed:
        if stop["category"] == "Stay" and not stop.get("locked") and ends and minutes(stop["start_time"]) <= max(ends):
            slot = max(22 * 60, max(ends) + 15)
            if slot <= LAST_START:
                moves.append({"activity_id": stop["activity_id"], "start_time": clock(slot),
                              "why": f"Moved {stop['name']} to {clock(slot)} so it is the last stop of the day"})
    return moves


def day_windows(weekly: list[tuple[int, int]], day: date) -> list[tuple[int, int]]:
    """A place's open spans on one date, in minutes since local midnight, from Google's weekly periods (Sunday first)."""
    offset = (day.weekday() + 1) % 7 * 1440
    spans = []
    for start, end in weekly:
        for shift in (-7 * 1440, 0):
            first, last = max(start + shift, offset), min(end + shift, offset + 1440)
            if first < last:
                spans.append((first - offset, last - offset))
    return sorted(spans)


def outside_hours(day: dict, open_hours: dict[str, list[tuple[int, int]]]) -> list[dict]:
    """Stops whose whole visit does not fit an open span that day. Stops with unknown hours are left out."""
    found = []
    for stop in day["stops"]:
        spans = open_hours.get(stop["activity_id"])
        if spans is None or not stop["start_time"] or stop["category"] == "Stay":
            continue
        start = minutes(stop["start_time"])
        if not any(first <= start and start + (stop["duration_minutes"] or 60) <= last for first, last in spans):
            found.append(stop)
    return found


SHORTEST_VISIT = 45  # minutes: shorter than this, a sight is not worth the trip, so it is left for the AI to swap


def hours_moves(day: dict, open_hours: dict[str, list[tuple[int, int]]], skip: set[str] = frozenset()) -> list[dict]:
    """Moves that put a stop planned while closed at the free time nearest its own, inside its opening hours.

    When the full visit fits nowhere, a shorter one is tried, down to half its length and never under SHORTEST_VISIT
    minutes: an hour inside the hours beats two hours while closed. A locked stop, a place closed all day or one with
    no free slot even then stays; the checks still report it."""
    wrong = [stop for stop in outside_hours(day, open_hours) if not stop.get("locked") and stop["activity_id"] not in skip]
    if not wrong:
        return []
    moving = {stop["activity_id"] for stop in wrong}
    busy = [(minutes(stop["start_time"]), minutes(stop["start_time"]) + (stop["duration_minutes"] or 0))
            for stop in _timed(day) if stop["activity_id"] not in moving and stop["category"] != "Stay"]
    moves = []
    for stop in wrong:
        start, planned = minutes(stop["start_time"]), stop["duration_minutes"] or 60
        best = length = None
        for length in range(planned, min(planned, max(SHORTEST_VISIT, planned // 2)) - 1, -15):
            slots = [slot for first, last in open_hours[stop["activity_id"]]
                     if (slot := _free_slot(busy, length, start, first, last - length)) is not None]
            if (best := min(slots, key=lambda slot: abs(slot - start), default=None)) is not None:
                break
        if best is None:
            busy.append((start, start + planned))
            continue
        busy.append((best, best + length))
        move = {"activity_id": stop["activity_id"], "start_time": clock(best),
                "why": f"Moved {stop['name']} to {clock(best)} to fit its opening hours"}
        if length != planned:
            move |= {"duration_minutes": length, "why": move["why"] + f", shortened to {length} min"}
        moves.append(move)
    return moves


DAYTIME_PLACE = re.compile(r"\b(park|gardens?|hill|fortress|castle|monastery|palace|cathedral|basilica|museum|gallery|zoo|"
                           r"cemetery|abbey)\b", re.IGNORECASE)


def _daytime_place(stop: dict) -> bool:
    return (stop["category"] in ("Nature", "Culture") or bool(DAYTIME_PLACE.search(stop["name"]))) \
        and not NIGHT_PLACE.search(stop["name"]) and not is_view_deck(stop["name"])


def _only(stop: dict, word: re.Pattern, other: re.Pattern) -> bool:
    """The tip names this meal and not the other ("a lunch before dinner" names both and is left alone)."""
    notes = stop.get("notes") or ""
    return bool(word.search(notes)) and not other.search(notes)


def _move_reason(stop: dict) -> str:
    if stop["category"] == "Food":
        return "to the evening, as its tip says dinner" if DINNER_NOTE.search(stop.get("notes") or "") else "to lunchtime"
    if _daytime_place(stop):
        return "to the afternoon, as it is not a night visit"
    return "after dinner" if NIGHT_PLACE.search(stop["name"]) else "to catch the sunset view"


def drive_minutes(meters: float) -> int:
    """One-way drive for a straight-line distance, stretched for roads at a country road speed."""
    return max(30, round(meters / 1000 * 1.25 / 75 * 60 / 5) * 5)


def day_trip_last_end(meters: float, minutes: int | None = None) -> int:
    """The minute a day trip's last stop should end by, so the drive back does not run past 21:30. `minutes` is a real
    one-way drive time when one is known; otherwise the straight-line estimate for `meters`."""
    return 21 * 60 + 30 - ((minutes or drive_minutes(meters)) + 29) // 30 * 30
