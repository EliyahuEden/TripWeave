import re
import unicodedata
from datetime import date, timedelta
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, field_validator, model_validator

from . import city_index, planning_style
from .schemas import Category, Name, Payload, TripInput, TripPreferences, TripStage
from .starter import DRAFT_CATALOGS, city_key
from .starter_contracts import StarterBrief, StarterPace

City = Literal["lisbon", "chengdu"]
MONTHS = "january february march april may june july august september october november december".split()
MONTH_NUMBERS = {name: number for number, name in enumerate(MONTHS, start=1)}
MONTH_NUMBERS.update({name[:3]: number for number, name in enumerate(MONTHS, start=1)})
MONTH_NUMBERS["sept"] = 9  # as common as "sep"
MONTH_PATTERN = "|".join(MONTH_NUMBERS)
EXPLICIT_DATE = re.compile(rf"\b(?:\d{{4}}-\d{{2}}-\d{{2}}|({MONTH_PATTERN})\.? (\d{{1,2}})(?:st|nd|rd|th)?,? (\d{{4}}))\b")
# "May 10-12, 2027", "May 10 to May 12, 2027", "Dec 28 through Jan 3, 2028": the year is written once, at the end.
MONTH_RANGE = re.compile(rf"\b({MONTH_PATTERN})\.? (\d{{1,2}})(?:st|nd|rd|th)?\s*(?:to|until|through|[-–—])\s*"
                         rf"(?:({MONTH_PATTERN})\.? )?(\d{{1,2}})(?:st|nd|rd|th)?,? (\d{{4}})\b")
# Words for each interest, kept broad because requests name dishes, sights and activities rather than categories. Drinks
# (wine, beer, whisky) are left out: a trip "for the wine" is not a request for restaurants.
INTERESTS: dict[Category, str] = {
    "Culture": r"culture|cultural|history|historic|heritage|museums?|temples?|monasteries|castles?|palaces?|cathedrals?|churches"
               r"|mosques?|shrines?|pagodas?|synagogues?|jewish quarter|galleries|art|arts|murals?|street art|ruins|ancient"
               r"|archaeolog\w*|medieval|roman|opera|theat(?:re|er)|concerts?|classical music|jazz|flamenco|tango|samba|fado"
               r"|festivals?|zen|tea ceremon(?:y|ies)|crafts?|pottery|glass ?making|bollywood|cinema|war history",
    "Nature": r"nature|parks?|gardens?|outdoors|wildlife|pandas?|beach(?:es)?|hik(?:e|es|ing)|trek(?:s|king)?|waterfalls?"
              r"|swim(?:s|ming)?|lakes?|mountains?|alps|fjords?|forests?|rainforests?|jungles?|islands?|coast(?:line)?"
              r"|snorkel(?:l?ing)?|diving|kayak(?:ing)?|boat trips?|whale watching|safaris?|deserts?|desert camping|volcano(?:es)?"
              r"|glaciers?|hot springs?|rice terraces|countryside|camping|cliffs?|caves?|maple leaves|autumn leaves|cherry blossoms?",
    "Food": r"food|foodie|cuisine|markets?|dining|restaurants?|street food|cafes?|coffee|gelato|cakes?|pastr(?:y|ies)|desserts?"
            r"|bakeries|brunch|snacks?|tacos?|tapas|pintxos|dim sum|sushi|ramen|noodles?|dumplings?|pizza|pasta|seafood"
            r"|steak|barbecue|bbq|chocolate|cheese|waffles?|crepes?|pho|curry|kebabs?|mezze|tagine|pierogi|smorrebrod"
            r"|cicchetti|aperitivo|tea houses?|cooking class(?:es)?|food tours?",
    "Sightseeing": r"sightseeing|architecture|landmarks?|viewpoints?|views?|old towns?|old city|old quarters?|medinas?"
                   r"|squares?|skyline|monuments?|walking tours?|city walks?|gondolas?|colonial buildings?|the peak",
    "Shopping": r"shopping|shops?|stores?|boutiques?|souvenirs?|souks?|bazaars?|malls?|designer|fashion|vintage|antiques?"
                r"|flea markets?|leather|tanneries",
}
# Interests the trip form keeps as "themes" because they are not place categories.
THEMES = {
    "Nightlife": r"nightlife|night life|nightclubs?|bars|izakayas?|live music",
    "Christmas markets": r"christmas markets?",
    "Scenic views": r"scenic|sunsets?|city views?",
    "Relaxation": r"spas?|onsen|hot springs?",
    # Places a drive from the city: a day of their own, not a stop in the day.
    "Day trips": r"day trips?|road trips?|waterfalls?|geysers?|glaciers?|lagoons?|volcano(?:es)?|national parks?|fjords?|countryside|safari",
}
PACE_SIGNALS: dict[StarterPace, str] = {
    "relaxed": r"relaxed|slow pace|slow-paced|slow days|easygoing|easy-going|easy pace|take it easy|leisurely|laid[- ]back"
               r"|gentle|unhurried|chill|chilled|no rush",
    "balanced": r"balanced|moderate pace",
    "active": r"active|fast pace|fast-paced|packed|action-packed|jam-packed|adventurous|busy|full days|non-stop|intense",
}
NUMBERS = {name: value for value, name in enumerate(
    "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(), start=1
)}
NUMBER_PATTERN = r"\d{1,3}|" + "|".join(NUMBERS)
# Group words with no number, read only when no count like "2 travelers" was given.
GROUP_SIZES = (
    (rf"family of ({NUMBER_PATTERN})", None),
    (r"couple|honeymoon|(?:with|and) (?:my|our) (?:partner|wife|husband|girlfriend|boyfriend|fianc[eé]e?)", 2),
    (r"(?:my|our) partner and (?:me|i)|me and my (?:partner|wife|husband|girlfriend|boyfriend|fianc[eé]e?)", 2),
    (r"solo|on my own|by myself|alone|just me", 1),
)
# People named as coming along ("with my parents", "me and my sister"): the group is them plus the writer.
COMPANIONS = {"parents": 2, "partner": 1, "wife": 1, "husband": 1, "girlfriend": 1, "boyfriend": 1, "fiance": 1, "fiancee": 1,
              "mum": 1, "mom": 1, "mother": 1, "dad": 1, "father": 1, "sister": 1, "brother": 1, "son": 1, "daughter": 1,
              "friend": 1, "best friend": 1, "grandmother": 1, "grandfather": 1, "grandma": 1, "grandpa": 1}
# Children with no number ("with my wife and kids"): the group size is unknown, so no rule guesses it.
UNCOUNTED_KIDS = re.compile(r"\b(?:my|our|the|with|and) (?:kids|children)\b")
GROUP_OF = re.compile(rf"\b(?:group|party) of ({NUMBER_PATTERN})\b|\bwe are ({NUMBER_PATTERN})\b")
WITH_FRIENDS = re.compile(rf"\b(?:with|and) (?:my |our )?({NUMBER_PATTERN}) (?:other )?(?:friends|colleagues|cousins|buddies)\b")
# "three of us", "the two of us": the whole group, counting the writer.
GROUP_OF_US = re.compile(rf"\b(?:the\s+)?({NUMBER_PATTERN})\s+of\s+us\b")
# Capitalised words in the request, up to three in a row ("Mexico City", "Hoi An"), to look up as city names.
NAME_WORDS = re.compile(r"[^\W\d_][\w'’-]*")
NOT_PLACES = set(MONTHS) | {name[:3] for name in MONTHS} | {"sept", 
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "i"}
# Everyday words that are also cities. At the start of a sentence they are capitalised anyway, so there they don't count.
COMMON_WORDS = {"nice", "reading", "split", "bath", "mobile", "orange", "deal", "hope", "victoria", "florence"}
# "Belém Tower" or "Chengdu Panda Base" is a landmark: a city name followed by one of these words is not a destination.
LANDMARK_WORDS = {"tower", "palace", "castle", "museum", "park", "garden", "gardens", "square", "bridge", "street", "market",
                  "station", "airport", "beach", "cathedral", "church", "temple", "base", "hotel", "monastery", "zoo"}
# A name must belong to a city at least this big to count when nothing else marks it as a place. Smaller towns share
# their names with words people capitalise ("Christmas", "Going", "Old Town").
NAMED_CITY_POPULATION = 20_000


def _quantities(text: str, units: str) -> set[int]:
    return {int(value) if value.isdecimal() else NUMBERS[value]
            for value in re.findall(rf"\b({NUMBER_PATTERN})[\s-]+(?:{units})\b", text)}


class PromptRequest(Payload):
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=600)]


class AssistedPrompt(PromptRequest):
    consent: Literal[True]


class DestinationSuggestion(Payload):
    name: Name
    timezone: str | None = None
    days: int | None = Field(default=None, ge=1, le=60)


class PromptBrief(Payload):
    destination: City | None = None
    destinations: list[DestinationSuggestion] = Field(default_factory=list)
    start_date: date | None = None
    end_date: date | None = None
    duration_days: int | None = None
    travel_month: str | None = None
    pace: StarterPace | None = None
    travelers: int | None = Field(default=None, ge=1, le=20)
    interests: list[Category] = Field(default_factory=list)
    themes: list[str] = Field(default_factory=list)
    must_visit: list[str] = Field(default_factory=list)
    protect_arrival: bool = False
    # How the traveller wants their days, in plain words ("Friday: mostly shopping, no museums, evening kept free").
    wishes: list[str] = Field(default_factory=list)
    questions: list[str] = Field(default_factory=list)
    interpretation: Literal["local", "model", "local_fallback"] = "local"


class BriefDestination(Payload):
    name: Name
    timezone: str = Field(min_length=1, max_length=80)
    days: int = Field(ge=1, le=60)
    arrival_day: bool = False

    @field_validator("timezone")
    @classmethod
    def valid_zone(cls, value: str) -> str:
        return TripInput.valid_zone(value)


class CreateFromBrief(Payload):
    name: Name
    destination: City | None = None
    destinations: list[BriefDestination] = Field(default_factory=list, max_length=10)
    start_date: date
    end_date: date
    brief: StarterBrief
    preferences: TripPreferences | None = None
    generate: bool = True
    request_key: UUID
    placeholder_dates: bool = False  # the traveller was flexible and the page picked the dates

    @model_validator(mode="after")
    def validate_route(self):
        length = (self.end_date - self.start_date).days + 1
        if not 1 <= length <= 60:
            raise ValueError("Choose an ordered date range of 1 to 60 days.")
        if bool(self.destination) == bool(self.destinations):
            raise ValueError("Confirm at least one destination.")
        if self.destinations and sum(city.days for city in self.destinations) != length:
            raise ValueError("The destination days must add up to the trip length.")
        keys = [city_key(city.name) for city in self.destinations]
        if len(keys) != len(set(keys)):
            raise ValueError("Give each destination a distinct name. Include its country or region if needed.")
        return self

    def itinerary_stages(self) -> list[TripStage]:
        stages = []
        offset = 0
        for city in self.destinations:
            start = self.start_date + timedelta(days=offset)
            end = self.start_date + timedelta(days=offset + city.days - 1)
            offset += city.days
            if city.arrival_day:
                stages.append(TripStage(destination=city.name, start_date=start, end_date=start, timezone=city.timezone, kind="travel"))
                if start == end:
                    continue
                start += timedelta(days=1)
            stages.append(TripStage(destination=city.name, start_date=start, end_date=end, timezone=city.timezone))
        return stages


def _plain(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.casefold())
    return "".join(letter for letter in decomposed if not unicodedata.combining(letter))


_DESTINATIONS = re.compile(r"\b(?:destinations?\s*:\s*|(?:trip|holiday|vacation|days?|weeks?|stay|staying|start)\s+(?:in|to)\s+|visit\s+)", re.I)
_DETAILS = re.compile(rf"\s+(?:starting|from|between|on|with|during|next|in\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|autumn|fall|winter)\b|for(?!\s+(?:{NUMBER_PATTERN})\s+days?\b))\b|(?<!\bSt)(?<!\bMt)\.|[!?;:\n]", re.I)
_SEPARATORS = re.compile(r"\s*(?:→|->)\s*|\s+(?:and then|then|and)\s+", re.I)
_STOP_DAYS = re.compile(rf"\s+(?:for\s+({NUMBER_PATTERN})\s+days?|\(({NUMBER_PATTERN})\s+days?\))(?=\s|[,;.!?]|$)", re.I)


def read_destinations(prompt: str, text: str) -> tuple[list[DestinationSuggestion], str]:
    heading = _DESTINATIONS.search(prompt)
    start = heading.end() if heading else 0
    raw = _DETAILS.split(prompt[start:], maxsplit=1)[0]
    suggestions = _suggest(raw, bool(heading))
    if not suggestions and not heading and ":" in prompt:
        # "5 days from September 10: Rome then Florence" names the cities after the colon, not after "in".
        start = prompt.index(":") + 1
        raw = re.split(r"\s+by\s+", _DETAILS.split(prompt[start:], maxsplit=1)[0], maxsplit=1)[0]
        suggestions = _suggest(raw, False)
    suggestions = _with_named_cities(prompt, suggestions, bool(heading))
    if not suggestions:
        for match in re.finditer(r"\b(?:lisbon|lisboa|chengdu)\b", text):
            key = city_key(match.group())
            name, zone, _ = DRAFT_CATALOGS[key]
            suggestions.setdefault(key, DestinationSuggestion(name=name, timezone=zone))
    values = list(suggestions.values())[:10]
    if any(city.days for city in values):
        text = _plain(prompt[:start] + _STOP_DAYS.sub("", raw) + prompt[start + len(raw):])
    return values, text


def _suggest(raw: str, headed: bool) -> dict[str, DestinationSuggestion]:
    suggestions = {}
    for segment in _SEPARATORS.split(raw):
        length = _STOP_DAYS.search(segment)
        name = _STOP_DAYS.sub("", segment).strip(" ,:–—-")
        if not 0 < len(name) <= 120 or len(name.split()) > 8 or not any(letter.isalpha() for letter in name):
            continue
        days = None
        if length:
            quantity = (length[1] or length[2]).casefold()
            count = int(quantity) if quantity.isdecimal() else NUMBERS[quantity]
            days = count if 1 <= count <= 60 else None
        known = DRAFT_CATALOGS.get(city_key(name))
        found, zone = (True, known[1]) if known else city_index.suggest_timezone(name)
        if headed or found:
            suggestions.setdefault(city_key(name), DestinationSuggestion(name=known[0] if known else name, timezone=zone, days=days))
    return suggestions


def _named_cities(prompt: str) -> list[tuple[int, str]]:
    """Capitalised names anywhere in the request that are cities, with where they start, longest name first."""
    words = list(NAME_WORDS.finditer(prompt))
    found, index = [], 0
    while index < len(words):
        for size in (3, 2, 1):
            group = words[index:index + size]
            if len(group) < size or not all(word.group()[0].isupper() for word in group):
                continue
            if any(prompt[left.end():right.start()].strip() for left, right in zip(group, group[1:])):
                continue  # "Rome, Florence" is two names, not one
            name = prompt[group[0].start():group[-1].end()]
            sentence_start = re.search(r"(?:^|[.!?\n])\W*$", prompt[:group[0].start()])
            if name.casefold() in NOT_PLACES or (name.casefold() in COMMON_WORDS and sentence_start):
                continue
            after = words[index + size] if index + size < len(words) else None
            if after and not prompt[group[-1].end():after.start()].strip() and after.group().casefold() in LANDMARK_WORDS:
                continue
            if city_key(name) in DRAFT_CATALOGS or city_index.is_destination(name, NAMED_CITY_POPULATION):
                found.append((group[0].start(), name))
                index += size
                break
        else:
            index += 1
    return found


def _with_named_cities(prompt: str, suggestions: dict[str, DestinationSuggestion],
                       headed: bool) -> dict[str, DestinationSuggestion]:
    """Adds the cities named anywhere in the request to the ones read after "in" or "to", in the order they are written.

    Once a real city is found, words read after "in" that are not places at all ("October", "april 2027, pandas") are
    dropped, and so is a country the cities are in ("Peru: Lima and Cusco"). Smaller places the request led in with
    ("to Lisbon and Sintra") stay; without that lead-in, a leftover must be a real destination ("my partner and me")."""
    named = _named_cities(prompt)
    if not named:
        return suggestions
    folded = prompt.casefold()
    placed = [(folded.find(city.name.casefold()), key, city) for key, city in suggestions.items()
              if key in DRAFT_CATALOGS or (_place_name(city.name) and (
                  headed or city_index.is_destination(city.name, NAMED_CITY_POPULATION)))]
    # "Paris, France" or "RÓME, Italy", already read with its country, is not named a second time by "Paris" or "RÓME".
    read = {city_index.normalize(city.name.split(",")[0]) for _, _, city in placed}
    for start, name in named:
        if city_index.normalize(name) in read:
            continue
        key = city_key(name)
        known = DRAFT_CATALOGS.get(key)
        city = (DestinationSuggestion(name=known[0], timezone=known[1]) if known else
                DestinationSuggestion(name=name, timezone=city_index.suggest_timezone(name)[1]))
        placed.append((start, key, city))
    merged: dict[str, DestinationSuggestion] = {}
    for _, key, city in sorted(placed, key=lambda item: item[0] if item[0] >= 0 else len(prompt)):
        merged.setdefault(key, city)
    return merged


def _place_name(name: str) -> bool:
    """A name the index knows as a place and that is not a country's name."""
    folded = city_index.normalize(name)
    return city_index.suggest_timezone(name)[0] and not (len(folded) > 2 and folded in city_index.country_hubs())


def _lengths(text: str) -> set[int]:
    """Trip lengths in days: "5 days", "2 weeks", "a week", or "4 nights" (five days)."""
    weeks = _quantities(text, "weeks?") | ({1} if re.search(r"\ba week\b", text) else set())
    return _quantities(text, "days?") | {7 * count for count in weeks} | {count + 1 for count in _quantities(text, "nights?")}


def _group_size(text: str) -> set[int]:
    with_friends = WITH_FRIENDS.findall(text)
    if len(with_friends) == 1 and not _quantities(text, "travelers?|travellers?|people|adults?"):
        # "with three friends" is the writer and three more
        value = with_friends[0]
        return {1 + (int(value) if value.isdecimal() else NUMBERS[value])}
    counts = _quantities(text, "travelers?|travellers?|people|adults?|friends?")
    adults, children = _quantities(text, "adults?"), _quantities(text, "kids?|children|child")
    if len(adults) == 1 and len(children) == 1:  # "2 kids and 2 adults" is a group of four
        return {next(iter(adults)) + next(iter(children))}
    if counts:
        return counts
    stated = GROUP_OF_US.search(text) or GROUP_OF.search(text)
    if stated:
        value = next(group for group in stated.groups() if group)
        return {int(value) if value.isdecimal() else NUMBERS[value]}
    return _with_companions(text)


def _with_companions(text: str) -> set[int]:
    """1 + the people named after "my", when every one of them can be counted. "My kids" has no number, so no guess."""
    if UNCOUNTED_KIDS.search(text) or re.search(r"\bmy (?:family|friends)\b", text):
        return set()
    named = re.findall(rf"\bmy ({'|'.join(sorted(COMPANIONS, key=len, reverse=True))})\b", text)
    return {1 + sum(COMPANIONS[person] for person in named)} if named else set()


def interpret(data: PromptRequest) -> PromptBrief:
    text = _plain(data.prompt)
    result = PromptBrief()
    result.destinations, duration_text = read_destinations(data.prompt, text)
    cities = [city_key(city.name) for city in result.destinations]
    if len(cities) == 1 and cities[0] in DRAFT_CATALOGS:
        result.destination = cities[0]
    result.must_visit = [key for city in cities if city in DRAFT_CATALOGS for key, place in DRAFT_CATALOGS[city][2].items()
                         if re.search(rf"(?<!\w){re.escape(_plain(place.name))}(?!\w)", text)][:3]
    if not cities:
        result.questions.append("Add the cities you want to visit in travel order.")

    dates = []
    invalid_date = False
    ranges = list(MONTH_RANGE.finditer(text))
    for found in EXPLICIT_DATE.finditer(text):
        if len(ranges) == 1 and ranges[0].start() <= found.start() and found.end() <= ranges[0].end():
            continue  # "May 12, 2027" is the end of the range "May 10 to May 12, 2027"
        try:
            if found.group(1):
                dates.append(date(int(found.group(3)), MONTH_NUMBERS[found.group(1)], int(found.group(2))))
            else:
                dates.append(date.fromisoformat(found.group()))
        except ValueError:
            invalid_date = True
    if not dates and len(ranges) == 1:
        month, first_day, last_month, last_day, year = ranges[0].groups()
        try:
            end = date(int(year), MONTH_NUMBERS[last_month or month], int(last_day))
            start = date(int(year), MONTH_NUMBERS[month], int(first_day))
            if start > end and last_month:  # the range crosses New Year: the written year is the end's
                start = start.replace(year=start.year - 1)
            dates = [start, end]
        except ValueError:
            invalid_date = True
    elif ranges:
        invalid_date = True
    durations = _lengths(duration_text)
    if not durations and result.destinations and all(city.days for city in result.destinations):
        durations = {sum(city.days or 0 for city in result.destinations)}
    if len(durations) == 1:
        duration = next(iter(durations))
        if 1 <= duration <= 60:
            result.duration_days = duration
    month = re.search(rf"\b(?:in|during)\s+({MONTH_PATTERN})\b|\b({MONTH_PATTERN})\s+(?:trip|holiday|vacation)\b", text)
    if month:
        result.travel_month = f"{MONTH_NUMBERS[month[1] or month[2]]:02}"
    if not invalid_date and dates:
        result.start_date = dates[0]
        if len(dates) == 2 and 0 <= (dates[1] - dates[0]).days < 60 and (
            not durations or durations == {(dates[1] - dates[0]).days + 1}
        ):
            result.end_date = dates[1]
        elif len(dates) == 1 and len(durations) == 1:
            length = next(iter(durations))
            if 1 <= length <= 60 and (date.max - dates[0]).days >= length - 1:
                result.end_date = dates[0] + timedelta(days=length - 1)
    if result.start_date is None or result.end_date is None:
        result.questions.append("Confirm the start and end dates. Include the year or choose dates below.")

    paces = [pace for pace, words in PACE_SIGNALS.items() if re.search(rf"\b(?:{words})\b", text)]
    if len(paces) == 1:
        result.pace = paces[0]
    elif len(paces) > 1:
        result.questions.append("Which pace would you prefer?")
    counts = _group_size(text)
    if len(counts) == 1:
        count = next(iter(counts))
        result.travelers = count if 1 <= count <= 20 else None
    if not counts:
        for pattern, size in GROUP_SIZES:
            if size and UNCOUNTED_KIDS.search(text):
                continue  # "my wife and kids" is not a couple; "family of 5" still counts
            found = re.search(rf"\b(?:{pattern})\b", text)
            if found:
                value = size or (int(found[1]) if found[1].isdecimal() else NUMBERS[found[1]])
                result.travelers = value if 1 <= value <= 20 else None
                break
    if counts and result.travelers is None:
        result.questions.append("Confirm a group size from 1 to 20 travelers.")
    # "We don't want museums on Friday" names museums, but not as something wanted.
    wanted = text
    for words in [*INTERESTS.values(), *THEMES.values()]:
        for start, end in planning_style.negated_spans(wanted, words):
            wanted = wanted[:start] + " " * (end - start) + wanted[end:]
    result.interests = [item for item, words in INTERESTS.items() if re.search(rf"\b(?:{words})\b", wanted)]
    result.themes = [item for item, words in THEMES.items() if re.search(rf"\b(?:{words})\b", wanted)]
    result.wishes = planning_style.summary(planning_style.read(data.prompt))
    result.protect_arrival = bool(re.search(r"\b(?:leave|keep) (?:the )?arrival day (?:open|free)\b", text))
    return result
