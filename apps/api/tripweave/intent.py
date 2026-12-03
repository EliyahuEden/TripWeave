import re
from dataclasses import dataclass
from datetime import date, time

from .planning_contracts import MoveVisit, PlanningIntent
from .schemas import DayFocus

_CHECK = r"(?:check (?:the )?(?:schedule|itinerary|plan)|(?:find|check for) (?:timing )?(?:conflicts|overlaps)|validate (?:the )?(?:schedule|itinerary|plan))"
_REPAIR = r"(?:(?:fix|repair|resolve) (?:the )?(?:timing|overlaps|schedule|timing conflicts))"
_ROUTE = r"(?:(?:compare|optimi[sz]e|shorten) (?:the )?(?:day )?route|(?:reduce|minimi[sz]e) (?:the )?(?:travel|transit) time)"
_BUILD = r"(?:build (?:a )?(?:relaxed )?(?:schedule|plan|itinerary)|plan (?:the )?trip|schedule (?:the )?unscheduled activities)"
_SCOPE = r"(?:day [1-9][0-9]?|[0-9]{4}-[0-9]{2}-[0-9]{2}|this day|all days|the whole trip|the entire trip)"
_COMMAND = re.compile(fr"(?P<command>{_CHECK}|{_REPAIR}|{_ROUTE}|{_BUILD})(?: (?:on |for |in )?(?P<scope>{_SCOPE}))?")
_FOLLOWUP_SCOPE = re.compile(fr"(?:same|do the same|try|what about)(?: (?:for|on))? (?P<scope>{_SCOPE})")
_ROUTE_BY_DAY = re.compile(fr"(?:compare|optimi[sz]e|shorten) (?:the )?(?P<scope>{_SCOPE})(?:'s)? route")
_WEEKDAYS = "monday tuesday wednesday thursday friday saturday sunday".split()
_MOVE = re.compile(r"move (?:our |the )?(?P<name>.{1,120}?) to (?P<day>day [1-9][0-9]?|\d{4}-\d{2}-\d{2}|" + "|".join(_WEEKDAYS)
                   + r")(?P<when> morning| at \d{1,2}:\d{2})?")
_FOCUS = re.compile(r"make (?P<day>this day|day [1-9][0-9]?|\d{4}-\d{2}-\d{2}|" + "|".join(_WEEKDAYS)
                    + r") (?:more )?focused on (?P<topics>.+)")
_TOPICS = {"shopping": "Shopping", "restaurants": "Food", "food": "Food", "culture": "Culture", "nature": "Nature"}
_OPTIMIZE_DAY = re.compile(r"optimi[sz]e (?P<day>this day|day [1-9][0-9]?|\d{4}-\d{2}-\d{2}|" + "|".join(_WEEKDAYS) + r")")
HELP = "Try “Check the schedule”, “Fix overlaps”, “Build a relaxed plan”, or “Compare route for day 2”."


@dataclass(frozen=True)
class Interpretation:
    intent: PlanningIntent | None
    message: str | None = None


def normalized_prompt(prompt: str) -> str:
    normalized = " ".join(prompt.lower().replace("’", "'").split()).rstrip(".!?").strip()
    return re.sub(r"^(?:please )?(?:can you )?(?:please )?", "", normalized).removesuffix(", please").removesuffix(" please")


def interpret_followup(prompt: str, days: tuple[date, ...], context_day: date | None, prior: PlanningIntent) -> Interpretation:
    normalized = normalized_prompt(prompt)
    inherited_day = prior.day or context_day
    if prior.action == "focus" and prior.focus and (scope := _FOLLOWUP_SCOPE.fullmatch(normalized)):
        day = resolve_day(scope["scope"], days, inherited_day)
        if day is None:
            return Interpretation(None, "Choose one trip day for this focus.")
        return Interpretation(PlanningIntent(action="focus", day=day, focus=DayFocus(day=day, categories=prior.focus.categories)))
    if prior.action not in {"move", "focus"} and (scope := _FOLLOWUP_SCOPE.fullmatch(normalized)):
        command = {
            "check": "check the schedule", "repair": "fix overlaps", "route": "compare route",
            "build": "build a relaxed plan" if prior.pace == "relaxed" else "build a plan",
        }[prior.action]
        return interpret(command + " for " + scope["scope"], days, inherited_day)
    if normalized in {"make it more relaxed", "try a relaxed pace"} and prior.action == "build":
        day = " for " + prior.day.isoformat() if prior.day else ""
        return interpret("build a relaxed plan" + day, days, inherited_day)
    command = _COMMAND.fullmatch(normalized)
    if command is not None and command["scope"] is None and prior.day is not None:
        return interpret(normalized + " for this day", days, inherited_day)
    parsed = interpret(prompt, days, inherited_day)
    if parsed.message == HELP:
        return Interpretation(None, "Try 'Same for day 2' or write one complete planning request.")
    return parsed


def interpret(prompt: str, days: tuple[date, ...], context_day: date | None) -> Interpretation:
    normalized = normalized_prompt(prompt)
    first, _, second = normalized.partition(" and make ")
    if move := _MOVE.fullmatch(first):
        day = resolve_day(move["day"], days, context_day)
        if day is None:
            return Interpretation(None, "Name the specific trip day or calendar date for this move.")
        focus = None
        if second:
            focus = read_focus(_FOCUS.fullmatch("make " + second), days, context_day)
            if not focus or focus.day == day:
                return Interpretation(None, "Choose a different trip day and a focus such as shopping, food, culture or nature.")
        when = (move["when"] or "").strip()
        try:
            start = time(*map(int, when.removeprefix("at ").split(":"))) if when.startswith("at ") else None
        except ValueError:
            return Interpretation(None, "Use a valid local time for the visit.")
        return Interpretation(PlanningIntent(action="move", day=day, move=MoveVisit(name=move["name"], start=start, morning=when == "morning", focus=focus)))
    if match_focus := _FOCUS.fullmatch(normalized):
        focus = read_focus(match_focus, days, context_day)
        if not focus:
            return Interpretation(None, "Choose one trip day and a focus such as shopping, food, culture or nature.")
        return Interpretation(PlanningIntent(action="focus", day=focus.day, focus=focus))
    if optimize := _OPTIMIZE_DAY.fullmatch(normalized):
        day = resolve_day(optimize["day"], days, context_day)
        return Interpretation(PlanningIntent(action="route", day=day)) if day else Interpretation(None, "Choose one trip day to optimize.")
    match = _COMMAND.fullmatch(normalized)
    if match:
        command = match["command"]
        action = "check" if re.fullmatch(_CHECK, command) else "repair" if re.fullmatch(_REPAIR, command) else "build" if re.fullmatch(_BUILD, command) else "route"
        scope = match["scope"]
    else:
        route_match = _ROUTE_BY_DAY.fullmatch(normalized)
        if route_match is None:
            return Interpretation(None, HELP)
        action, scope = "route", route_match["scope"]

    day = None
    if scope == "this day" or (scope is None and action == "route"):
        if context_day not in days:
            return Interpretation(None, "Choose a trip day or name one in the request.")
        day = context_day
    elif scope and scope.startswith("day "):
        index = int(scope.split()[1]) - 1
        if index >= len(days):
            return Interpretation(None, f"Choose a day from 1 to {len(days)}.")
        day = days[index]
    elif scope and scope[0].isdigit():
        try:
            day = date.fromisoformat(scope)
        except ValueError:
            return Interpretation(None, "Enter a valid date within this trip.")
        if day not in days:
            return Interpretation(None, "Choose a date within this trip.")
    if action == "route" and day is None:
        return Interpretation(None, "Compare one day at a time. Name a trip day in the request.")
    pace = ("relaxed" if "relaxed" in normalized else "standard") if action == "build" else None
    return Interpretation(PlanningIntent(action=action, day=day, pace=pace))


def read_focus(match: re.Match[str] | None, days: tuple[date, ...], context_day: date | None) -> DayFocus | None:
    if match is None:
        return None
    day = resolve_day(match["day"], days, context_day)
    topics = re.split(r"\s+and\s+|\s*,\s*(?:and\s+)?", match["topics"])
    if day is None or any(topic not in _TOPICS for topic in topics):
        return None
    return DayFocus(day=day, categories=list(dict.fromkeys(_TOPICS[topic] for topic in topics)))


def resolve_day(target: str, days: tuple[date, ...], context_day: date | None) -> date | None:
    if target in _WEEKDAYS:
        matches = [day for day in days if day.weekday() == _WEEKDAYS.index(target)]
        return matches[0] if len(matches) == 1 else None
    selected = interpret("check schedule for " + target, days, context_day)
    return selected.intent.day if selected.intent else None
