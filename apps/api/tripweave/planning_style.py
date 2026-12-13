"""What the traveller wants from their days, read from their own words, and the planning rules that follow from it.

The planner has sensible defaults (lunch and dinner, an after-dinner stop on a full day, short gaps). They are defaults,
not rules: "Friday should be mostly shopping and relaxing, no museums, and leave the evening free" must change what the
assistant is told, what the save checks flag and what the server fills in on its own. Hard rules (real places, locked
stops, opening hours, no overlaps) never come from here and are never loosened by it.

Reading is deterministic: the same words always give the same rules, so the free evaluation can check it."""

import re
import unicodedata
from dataclasses import dataclass, field, replace

WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
PARTS = ("morning", "afternoon", "evening")
NUMBERS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
           "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6, "seventh": 7}

# What a day can be about. A focus word that is negated ("no shopping") is an avoid instead.
FOCUS = {
    "shopping": r"shopping|shops?|boutiques|malls?|markets? to shop",
    "rest": r"relax(?:ing|ed)?|rest(?:ing)?|downtime|take it easy|chill(?:ing)?|lazy|spa",
    "food": r"food|eating|restaurants|culinary|foodie",
    "nature": r"nature|hik(?:e|es|ing)|outdoors|parks?|beach(?:es)?",
    "culture": r"museums?|galleries|culture|history",
    "sightseeing": r"sightseeing|sights|landmarks",
    "nightlife": r"nightlife|clubs|clubbing|bars|partying|going out",
}
# What can be avoided, and the stop names and categories that count as it.
AVOID = {
    "museums": r"museums?|galleries|gallery",
    "nightlife": r"nightlife|night ?clubs?|clubs|clubbing|bars|pubs|partying",
    "shopping": r"shopping|shops|malls?",
    "sightseeing": r"sightseeing|tourist (?:sights|attractions|traps)|landmarks",
    "churches": r"churches|cathedrals|temples|shrines|religious sites",
    "hiking": r"hik(?:e|es|ing)|long walks|steep climbs?",
}
NEGATION = r"(?:no|not|without|avoid|skip|skipping|never|nothing like|hate|dislike|don'?t (?:want|like|need|do|care for)|do not (?:want|like|need)|not into|not interested in|no more|none of the)"

DAY_REF = re.compile(
    r"\b(?P<weekday>monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b"
    r"|\bday (?P<number>\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b"
    r"|\b(?P<ordinal>first|second|third|fourth|fifth|sixth|seventh) day\b"
    r"|\b(?P<edge>arrival|last|final|departure) day\b|\bweekends?\b")
CLAUSE = re.compile(r"(?<!\b[a-z])[.!?;\n]+|,?\s+\bbut\b\s+")

FREE_PART = re.compile(
    rf"\b(?:leave|keep|want|prefer|have)\s+(?:the\s+|our\s+|my\s+)?(?P<a>{'|'.join(PARTS)})(?P<pa>s)?(?:\s+of\s+(?:the\s+)?[\w']+(?:\s+\d+)?)?\s+(?:free|open|empty|unplanned|off|clear)\b"
    rf"|(?<![-\w])free\s+(?P<b>{'|'.join(PARTS)})(?P<pb>s)?\b"
    rf"|\b(?P<c>{'|'.join(PARTS)})(?P<pc>s)?\s+(?:free|off|open|to ourselves|to myself)\b"
    rf"|\bnothing (?:planned )?(?:in|for) the (?P<d>{'|'.join(PARTS)})\b"
    rf"|\bno (?P<e>evening|night|morning|afternoon) (?:activities|plans|stops|sightseeing)\b"
    rf"|\b(?:remove|drop|cut) (?:the |all )?(?P<f>evening|morning|afternoon) (?:activities|stops|plans)\b")
WANT_PART = re.compile(r"\b(?:add|plan|want|include|fill)\s+(?:an?\s+|some\s+|the\s+)?(?P<part>evening|morning|afternoon|night|after[- ]dinner)\b")
QUIET_EVENINGS = re.compile(r"\bearly (?:evenings|nights|to bed|bedtime)\b|\bback (?:at|to) the (?:hotel|apartment) (?:by|before)\b|\bquiet evenings\b|\bin bed by\b")
LATE_MORNINGS = re.compile(r"\b(?:late|slow|lazy) (?:mornings|starts?)\b|\bsleep(?:ing)? in\b|\blie[- ]ins?\b|\bnot (?:an? )?early risers?\b|\bstart (?:the day )?late\b")
EARLY_MORNINGS = re.compile(r"\bearly (?:starts?|risers?|mornings)\b|\bstart (?:the day )?early\b|\bfrom 8\b|\bat 8 ?am\b")
FLEXIBLE_MEALS = re.compile(
    r"\bflexible (?:meals|lunch(?:es)?|dinners?|eating)\b|\bmeals? (?:flexible|as we go|on the go)\b"
    r"|\bno (?:restaurant |dinner |table )?(?:reservations|bookings)\b|\beat (?:wherever|as we go|whenever)\b"
    r"|\b(?:don'?t|do not|no need to) (?:plan|schedule|book) (?:the )?(?:meals|restaurants|lunch|dinner)s?\b"
    r"|\b(?:restaurants|meals) (?:only )?as (?:optional )?suggestions\b|\boptional (?:restaurants|meals)\b")
LOW_WALKING = re.compile(
    r"\b(?:minimal|limited|little|not much|less|minimum|no long|short) walk(?:ing|s)?\b|\bcan'?t walk (?:far|much|long)\b"
    r"|\bbad (?:knees|back|hip)\b|\bwheelchair\b|\bmobility\b|\bwalk as little\b|\bstroller\b|\bpushchair\b")
FREE_TIME = re.compile(r"\b(?:frequent|plenty of|lots of|regular) breaks\b|\bfew (?:scheduled )?(?:attractions|sights|activities|stops)\b|\bfree time\b|\bdowntime\b|\bspontaneous\b|\bunplanned time\b|\btime to (?:wander|explore on our own)\b|\bnot every hour\b")
STEP_FREE = re.compile(r"\bwheelchairs?\b|\bstep[- ]free\b|\bstroller\b|\bpushchair\b|\bpram\b|\b(?:no|avoid|can'?t (?:do|climb|manage)|cannot (?:do|climb|manage)) (?:steep )?(?:stairs|steps)\b"
                       r"|\b(?:lifts?|elevators?) only\b|\bwalking (?:frame|aid)\b|\bmobility (?:aid|scooter|issues?)\b")
# A place named in the request: capitalised words after a "must see" or "skip" phrase. Read from the original text, since
# the capitals are what tell a name ("the Louvre") from a kind ("museums").
NAME = r"(?:the\s+)?[A-Z][\w'’-]*(?:\s+(?:(?:of|de|la|le|del|di|da|du|the|and|&|des|van|von)\s+)?[A-Z0-9][\w'’-]*)*"
MUST_SEE = re.compile(r"(?i:\b(?:must[- ]sees?|must[- ]visit|have to see|has to include|want to see|would love to see|don'?t want to miss|do not want to miss"
                      r"|can'?t miss|cannot miss|definitely (?:see|visit)|make sure (?:we|to) (?:see|visit|include))\b:?\s+)(?P<names>"
                      + NAME + r"(?:\s*(?:,|\band\b)\s*" + NAME + r")*)")
SKIP_PLACE = re.compile(r"(?i:\b(?:skip|avoid|not interested in|no need to see|don'?t take us to|do not take us to|already (?:seen|visited|been to)"
                        r"|we'?ve (?:seen|been to|done))\b:?\s+)(?P<names>" + NAME + r"(?:\s*(?:,|\band\b)\s*" + NAME + r")*)")
# The same phrases followed by a name in lower case ("we must see the louvre"). Read more carefully: a kind of place
# ("skip museums"), an amount ("want to see some markets") or a habit ("avoid walking") is not a name.
MUST_SEE_ANY = re.compile(MUST_SEE.pattern.split("(?P<names>")[0] + r"(?P<names>[^.;:!?\n]+)")
SKIP_ANY = re.compile(SKIP_PLACE.pattern.split("(?P<names>")[0] + r"(?P<names>[^.;:!?\n]+)")
NAME_ENDS = {"and", "but", "on", "in", "at", "because", "with", "then", "before", "after", "too", "please", "while", "for",
             "during", "today", "tomorrow", "if", "so", "since", "as", "we", "i", "it", "when", "or", "this", "that", "is", "are",
             "morning", "afternoon", "evening", "night", "first", "again", "there", "also", "early", "late", "maybe",
             "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "day", "though"}
NOT_A_NAME = re.compile(r"^(?:some|a|an|any|more|lots|many|all|every|local|good|great|nice|other|our|my|your|their|those|these|"
                        r"it|them|that|this|everything|anything|something|nothing|crowds?|queues?|lines?|traffic|places?|things?|"
                        r"tourist|tourists|stuff|much|too)\b|\w+ing\b|\b(?:museums|churches|shops|sights|markets|restaurants|bars|"
                        r"clubs|parks|beaches|temples|galleries|attractions|landmarks|monuments|views|stairs|steps)\b")
SMALL_WORDS = {"of", "de", "la", "le", "del", "di", "da", "du", "the", "and", "des", "van", "von"}
NOT_NAMES = {*(day.capitalize() for day in WEEKDAYS), "I", "We", "Day", "Christmas", "January", "February", "March", "April", "May",
             "June", "July", "August", "September", "October", "November", "December", "Easter"}
KIDS = re.compile(r"\b(?:kids|children|toddlers?|baby|babies|our son|our daughter|little ones)\b")
NIGHTLIFE = re.compile(r"\bnightlife\b|\bclubs?\b|\bclubbing\b|\bbar hopping\b|\bgoing out at night\b|\bparty\b")


def plain(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.casefold().replace("’", "'"))
    return "".join(letter for letter in decomposed if not unicodedata.combining(letter))


def negated_spans(text: str, words: str) -> list[tuple[int, int]]:
    """Where `words` is negated ("no museums", "we don't want museums on Friday"), so it is not read as wanted."""
    pattern = re.compile(rf"\b{NEGATION}\s+(?:\w+\s+){{0,3}}?(?:{words})\b")
    return [found.span() for found in pattern.finditer(text)]


@dataclass(frozen=True)
class DayWish:
    focus: frozenset[str] = frozenset()
    avoid: frozenset[str] = frozenset()
    free: frozenset[str] = frozenset()      # parts of the day to keep free: morning, afternoon, evening
    wanted: frozenset[str] = frozenset()    # parts asked for after all ("add an evening stop on day 2")

    def merged(self, later: "DayWish") -> "DayWish":
        free = (self.free - later.wanted) | later.free
        return DayWish(self.focus | later.focus, self.avoid | later.avoid, free, (self.wanted - later.free) | later.wanted)

    def __bool__(self) -> bool:
        return bool(self.focus or self.avoid or self.free or self.wanted)


@dataclass(frozen=True)
class Style:
    mornings: str = ""        # early | late
    evenings: str = ""        # quiet | nightlife
    meals: str = ""           # flexible
    walking: str = ""         # low
    free_time: bool = False
    kids: bool = False
    step_free: bool = False
    must_see: tuple[str, ...] = ()     # places the traveller named to include
    skip_places: tuple[str, ...] = ()  # places the traveller named to leave out
    every_day: DayWish = DayWish()
    days: dict[str, DayWish] = field(default_factory=dict)   # "friday", "day 3", "first", "last"

    def merged(self, later: "Style") -> "Style":
        days = dict(self.days)
        for key, wish in later.days.items():
            days[key] = days.get(key, DayWish()).merged(wish)
        return replace(self, mornings=later.mornings or self.mornings, evenings=later.evenings or self.evenings,
                       meals=later.meals or self.meals, walking=later.walking or self.walking,
                       free_time=self.free_time or later.free_time, kids=self.kids or later.kids,
                       step_free=self.step_free or later.step_free,
                       # Named later wins: "skip the Louvre" after "we must see the Louvre" leaves it out.
                       must_see=_names([*(name for name in self.must_see if not _named(name, later.skip_places)), *later.must_see]),
                       skip_places=_names([*(name for name in self.skip_places if not _named(name, later.must_see)), *later.skip_places]),
                       every_day=self.every_day.merged(later.every_day), days=days)

    def wish(self, weekday: str, number: int, count: int) -> DayWish:
        """Everything the traveller asked of one day: the whole trip's wishes, then its weekday's and its number's."""
        result = self.every_day
        keys = [weekday.casefold(), f"day {number}"] + (["first"] if number == 1 else []) + (["last"] if number == count else [])
        for key in keys:
            if key in self.days:
                result = result.merged(self.days[key])
        return result


def _day_keys(clause: str) -> list[str]:
    keys = []
    for found in DAY_REF.finditer(clause):
        if found["weekday"]:
            keys.append(found["weekday"])
        elif found["number"]:
            number = found["number"]
            keys.append(f"day {int(number) if number.isdecimal() else NUMBERS[number]}")
        elif found["ordinal"]:
            keys.append(f"day {NUMBERS[found['ordinal']]}")
        elif found["edge"]:
            keys.append("first" if found["edge"] == "arrival" else "last")
        else:
            keys += ["saturday", "sunday"]
    return list(dict.fromkeys(keys))


def _by_day(clause: str) -> list[str]:
    """"Saturday is for shopping and Sunday should be relaxed" is two wishes: cut at the last comma or "and" before each
    later day named. "Saturday and Sunday are for shopping" has nothing between the days, so it stays one wish."""
    refs = list(DAY_REF.finditer(clause))
    cuts = [0]
    for before, after in zip(refs, refs[1:]):
        between = clause[before.end():after.start()]
        joins = list(re.finditer(r",|\b(?:and|or|while|whereas)\b", between))
        if joins and not re.fullmatch(r"\s*(?:and|or|,|&)\s*", between):
            cuts.append(before.end() + joins[-1].start())
    cuts.append(len(clause))
    return [clause[start:end] for start, end in zip(cuts, cuts[1:])]


def _clause_wish(clause: str) -> tuple[DayWish, bool]:
    """One clause's wishes, and whether it speaks of one part of a day ("the evening") rather than every day's."""
    avoid = set()
    for kind, words in AVOID.items():
        if negated_spans(clause, words):
            avoid.add(kind)
    cleaned = clause
    for start, end in sorted((span for words in AVOID.values() for span in negated_spans(clause, words)), reverse=True):
        cleaned = cleaned[:start] + " " * (end - start) + cleaned[end:]
    focus = set()
    # Only a day's own focus ("Friday should be mostly shopping") is read here; a trip's interests come from the brief.
    if re.search(r"\b(?:mostly|mainly|just|only|all about|focus(?:ed)? on|for|be|is|as an?|dedicated to)\b", cleaned) or \
            re.search(r"\b(?:shopping|relax(?:ing|ed)?|rest) day\b", cleaned):
        focus = {kind for kind, words in FOCUS.items() if re.search(rf"\b(?:{words})\b", cleaned)}
    if re.search(r"\bmore relaxed\b|\blighter\b|\bslower\b|\beasier\b", cleaned):
        focus.add("rest")
    free, single = set(), False
    for found in FREE_PART.finditer(cleaned):
        group = next(name for name in "abcdef" if found[name])
        free.add(found[group].replace("night", "evening"))
        single = single or not (found.groupdict().get(f"p{group}"))
    wanted = {found["part"].replace("night", "evening").replace("after-dinner", "evening").replace("after dinner", "evening")
              for found in WANT_PART.finditer(cleaned)} - free
    return DayWish(frozenset(focus), frozenset(avoid), frozenset(free), frozenset(wanted)), single


def _names(found: list[str]) -> tuple[str, ...]:
    seen, result = set(), []
    for name in found:
        if name.casefold() not in seen:
            seen.add(name.casefold())
            result.append(name)
    return tuple(result)


def _named(name: str, names) -> bool:
    key = name.casefold()
    return any(key in other.casefold() or other.casefold() in key for other in names)


def _lower_names(text: str, pattern: re.Pattern) -> list[str]:
    found = []
    for match in pattern.finditer(text or ""):
        if match["names"][:1].isupper() or match["names"].lower().startswith("the ") and match["names"][4:5].isupper():
            continue  # read by the capitalised pass
        for part in re.split(r"\s*,\s*|\s+and\s+", match["names"].strip()):
            words, rest = [], re.sub(r"^the\s+", "", part.strip(" .'’"), flags=re.IGNORECASE).split()
            for word in rest:
                if word.lower() in NAME_ENDS or len(words) == 7:
                    break
                words.append(word)
            name = " ".join(words)
            if name and not NOT_A_NAME.search(plain(name)) and any(not candidate.isdigit() for candidate in words):
                found.append(" ".join(word if word.lower() in SMALL_WORDS else "-".join(piece[:1].upper() + piece[1:] for piece in word.split("-"))
                                      for word in words))
            if len(words) < len(rest):
                break  # the name ended inside this part; the rest of the sentence is about something else
    return found


def named_places(text: str, pattern: re.Pattern) -> tuple[str, ...]:
    lower = {MUST_SEE: MUST_SEE_ANY, SKIP_PLACE: SKIP_ANY}[pattern]
    found = _lower_names(text, lower)
    for match in pattern.finditer(text or ""):
        for part in re.split(r"\s*,\s*|\s+and\s+", match["names"]):
            name = re.sub(r"^the\s+", "", part.strip(" .'’"), flags=re.IGNORECASE)
            if name and name not in NOT_NAMES and not re.fullmatch(r"Day\s+\d+", name):
                found.append(name)
    return _names([name for name in found if name not in NOT_NAMES])


def mentions(name: str, places: tuple[str, ...]) -> str | None:
    """The named place this stop name is, or None: "Louvre" matches "Musée du Louvre"."""
    key = plain(name)
    return next((place for place in places if plain(place) in key or (len(key) > 3 and key in plain(place))), None)


def read(text: str) -> Style:
    """The style one piece of the traveller's writing asks for. Empty text gives the defaults."""
    original = text or ""
    text = plain(original)
    if not text.strip():
        return Style()
    style = Style(
        mornings="late" if LATE_MORNINGS.search(text) else "early" if EARLY_MORNINGS.search(text) else "",
        evenings="quiet" if QUIET_EVENINGS.search(text) else "nightlife" if NIGHTLIFE.search(text) and not negated_spans(text, AVOID["nightlife"]) else "",
        meals="flexible" if FLEXIBLE_MEALS.search(text) else "",
        walking="low" if LOW_WALKING.search(text) else "",
        free_time=bool(FREE_TIME.search(text)),
        kids=bool(KIDS.search(text)),
        step_free=bool(STEP_FREE.search(text)),
        must_see=named_places(original, MUST_SEE),
        skip_places=named_places(original, SKIP_PLACE),
    )
    every, days, last_keys = DayWish(), {}, []
    for sentence in re.split(r"(?<=[.!?\n])\s*", text):
        sentence_keys = []
        for clause in (part for piece in CLAUSE.split(sentence) for part in _by_day(piece)):
            if not clause or not clause.strip():
                continue
            keys = _day_keys(clause)
            wish, single = _clause_wish(clause)
            # "We don't want museums on Friday and we prefer to leave the evening free": the evening is Friday's.
            target = keys or sentence_keys or (last_keys if single else [])
            if keys:
                sentence_keys = keys
            if not wish:
                continue
            if target:
                for key in target:
                    days[key] = days.get(key, DayWish()).merged(wish)
            else:
                # A trip-wide clause sets what every day wants; a day's focus only comes with a named day.
                every = every.merged(replace(wish, focus=frozenset()))
        if sentence_keys:
            last_keys = sentence_keys
    return replace(style, every_day=every, days=days)


def for_texts(texts: list[str]) -> Style:
    """The traveller's wishes over everything they wrote, oldest first, so a later request wins."""
    style = Style()
    for text in texts:
        style = style.merged(read(text))
    return style


DEFAULT_START = "09:00"
STOPS = {"relaxed": "3-4", "balanced": "4-6", "active": "6-8", "packed": "6-8"}


def day_rules(style: Style, *, weekday: str, number: int, count: int, pace: str = "", rhythm: str = "") -> dict:
    """The soft rules for one day, after the traveller's wishes. Keys the checks and the assistant read:

    start: when the first stop is due; evening: "after_dinner" (a stop after dinner is expected), "optional", "quiet"
    (ends after dinner) or "free" (nothing from about 18:00); meals: "lunch_and_dinner", "lunch" or "flexible";
    max_shops, min_sights, fill_gaps, stops, avoid, focus, keep_free, walking, why."""
    wish = style.wish(weekday, number, count)
    rest = "rest" in wish.focus
    pace = "relaxed" if rest or (style.free_time and pace != "active") else (pace or "balanced")
    late = style.mornings == "late" or str(rhythm).casefold().startswith("later") or rest
    early = style.mornings == "early" or str(rhythm).casefold().startswith("early")
    keep_free = sorted(wish.free, key=PARTS.index)
    if "evening" in wish.free:
        evening = "free"
    elif style.evenings == "quiet" or style.kids:
        evening = "quiet"
    elif "evening" in wish.wanted or style.evenings == "nightlife" and pace != "relaxed":
        evening = "after_dinner"
    elif pace == "relaxed" or rest:
        evening = "optional"
    else:
        evening = "after_dinner"
    meals = "flexible" if style.meals == "flexible" else "lunch" if evening == "free" else "lunch_and_dinner"
    shopping_day = "shopping" in wish.focus
    sight_day = not (shopping_day or rest or wish.focus & {"food", "nightlife"})
    start = "12:00" if "morning" in wish.free else "10:30" if late else "08:30" if early else DEFAULT_START
    rules = {
        "start": start, "evening": evening, "meals": meals, "stops": STOPS.get(pace, "4-6"),
        "max_shops": None if shopping_day or "shopping" in wish.wanted else 2,
        "min_sights": 3 if sight_day and pace != "relaxed" and "sightseeing" not in wish.avoid else 0,
        "fill_gaps": not (rest or style.free_time or style.kids or pace == "relaxed" or keep_free),
        "avoid": sorted(wish.avoid), "focus": sorted(wish.focus), "keep_free": keep_free,
        "walking": "short" if style.walking == "low" or style.kids or style.step_free else "normal",
        "step_free": style.step_free, "skip_places": list(style.skip_places),
    }
    rules["why"] = _why(wish, style, rules)
    return rules


def _why(wish: DayWish, style: Style, rules: dict) -> list[str]:
    said = []
    if wish.focus:
        said.append("mostly " + " and ".join({"rest": "rest", "shopping": "shopping"}.get(item, item) for item in sorted(wish.focus)))
    if wish.avoid:
        said.append("no " + ", ".join(sorted(wish.avoid)))
    if rules["keep_free"]:
        said.append(" and ".join(rules["keep_free"]) + " kept free")
    if wish.wanted:
        said.append(" and ".join(sorted(wish.wanted)) + " stop wanted")
    if style.mornings == "late":
        said.append("late mornings")
    if style.meals == "flexible":
        said.append("flexible meals")
    if style.walking == "low":
        said.append("little walking")
    if style.kids:
        said.append("travelling with children")
    if style.step_free:
        said.append("step-free access")
    if style.evenings == "quiet":
        said.append("early evenings")
    if style.free_time:
        said.append("free time wanted")
    return said


def avoided(stop: dict, kinds: list[str]) -> str | None:
    """The avoided kind this stop is, from its name and category, or None."""
    name, category = stop.get("name") or "", stop.get("category") or ""
    for kind in kinds:
        if kind == "shopping" and category == "Shopping":
            return kind
        if kind == "sightseeing" and category == "Sightseeing":
            return kind
        if kind in AVOID and re.search(rf"\b(?:{AVOID[kind]})\b", plain(name)):
            return kind
        if kind == "nightlife" and re.search(r"\b(?:club|bar|pub|lounge|cocktail)\b", plain(name)):
            return kind
    return None


def summary(style: Style) -> list[str]:
    """The wishes in plain words, for the traveller to confirm before the trip is made."""
    lines = []
    trip_wide = _why(style.every_day, style, {"keep_free": sorted(style.every_day.free, key=PARTS.index)})
    if trip_wide:
        lines.append("Every day: " + ", ".join(trip_wide))
    if style.must_see:
        lines.append("Must see: " + ", ".join(style.must_see))
    if style.skip_places:
        lines.append("Leave out: " + ", ".join(style.skip_places))
    for key, wish in style.days.items():
        said = _why(wish, Style(), {"keep_free": sorted(wish.free, key=PARTS.index)})
        if said:
            label = {"first": "Arrival day", "last": "Last day"}.get(key, key.capitalize())
            lines.append(f"{label}: " + ", ".join(said))
    return lines
