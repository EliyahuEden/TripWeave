import re
from dataclasses import dataclass
from datetime import date

from .planning_contracts import PlanningIntent

_CHECK = r"(?:check (?:the )?(?:schedule|itinerary|plan)|(?:find|check for) (?:timing )?(?:conflicts|overlaps)|validate (?:the )?(?:schedule|itinerary|plan))"
_REPAIR = r"(?:(?:fix|repair|resolve) (?:the )?(?:timing|overlaps|schedule|timing conflicts))"
_ROUTE = r"(?:(?:compare|optimi[sz]e|shorten) (?:the )?(?:day )?route|(?:reduce|minimi[sz]e) (?:the )?(?:travel|transit) time)"
_BUILD = r"(?:build (?:a )?(?:relaxed )?(?:schedule|plan|itinerary)|plan (?:the )?trip|schedule (?:the )?unscheduled activities)"
_SCOPE = r"(?:day [1-9][0-9]?|[0-9]{4}-[0-9]{2}-[0-9]{2}|this day|all days|the whole trip|the entire trip)"
_COMMAND = re.compile(fr"(?P<command>{_CHECK}|{_REPAIR}|{_ROUTE}|{_BUILD})(?: (?:on |for |in )?(?P<scope>{_SCOPE}))?")
_ROUTE_BY_DAY = re.compile(fr"(?:compare|optimi[sz]e|shorten) (?:the )?(?P<scope>{_SCOPE})(?:'s)? route")
HELP = "Try “Check the schedule”, “Fix overlaps”, “Build a relaxed plan”, or “Compare route for day 2”."


@dataclass(frozen=True)
class Interpretation:
    intent: PlanningIntent | None
    message: str | None = None


def interpret(prompt: str, days: tuple[date, ...], context_day: date | None) -> Interpretation:
    normalized = " ".join(prompt.lower().replace("’", "'").split()).rstrip(".!?").strip()
    normalized = re.sub(r"^(?:please )?(?:can you )?(?:please )?", "", normalized).removesuffix(", please").removesuffix(" please")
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
