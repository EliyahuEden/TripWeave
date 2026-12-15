"""Local stand-ins for the OpenAI Responses API, Google Places API (New) and Google Routes API, for the AI browser tests only.

The real TripWeave API talks to this server through TRIPWEAVE_OPENAI_URL and TRIPWEAVE_GOOGLE_PLACES_URL, so the
whole path (tool loop, edits, undo, the browser stream) runs for real while the model's choices are scripted by the
traveller's request. Nothing here is reachable from outside this machine.
"""

import json
from datetime import UTC, datetime, timedelta
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LISBON = (38.7139, -9.1394)
# Fake places sit around the city the search asked about (its location bias), so the server's "far from this day's city" check holds.
BASES = {LISBON}  # every search centre seen so far (tests run in parallel against one server)
PLACES = {
    "seafood": [("seafoodharbour1", "Harbour Fish House", 4.6, 2), ("seafoodclam2", "Alfama Clam Bar", 4.4, 1)],
    "sights": [("sightcastle1", "Castle Viewpoint", 4.7, 0), ("sighttram2", "Old Tram Museum", 4.3, 1),
               ("sightgarden3", "Riverside Garden", 4.5, 0)],
}


def place(index, entry, kind, base=LISBON):
    pid, name, rating, price = entry
    return {
        "id": pid, "displayName": {"text": name}, "primaryType": kind,
        "location": {"latitude": base[0] + index * 0.004, "longitude": base[1] + index * 0.003},
        "formattedAddress": f"{index + 1} Rua Exemplo, Lisbon", "rating": rating, "userRatingCount": 160 + index,
        "priceLevel": ["PRICE_LEVEL_FREE", "PRICE_LEVEL_INEXPENSIVE", "PRICE_LEVEL_MODERATE"][price],
        "regularOpeningHours": {"weekdayDescriptions": ["Tuesday: 10:00 AM – 8:00 PM"]},
        "editorialSummary": {"text": f"A test place called {name}."},
    }


def tool(name, args, n):
    return {"type": "function_call", "name": name, "arguments": json.dumps(args), "call_id": f"call-{n}"}


def op(action, day, ref=None, start=None):
    return {"action": action, "day": day, "place_ref": ref, "activity_id": None, "position": None,
            "start_time": start, "duration_minutes": None, "notes": None}


def answer(text, refs=(), suggestions=("Make day 2 more relaxed",), sections=None):
    if sections is None:
        sections = [{"title": "Suggestions", "body": "Picked for this test.", "place_refs": list(refs),
                     "day": None, "time_blocks": []}] if refs else []
    return tool("reply", {"text": text, "sections": sections, "suggestions": list(suggestions)}, "reply")


def day_section(day, title, blocks):
    return {"title": title, "body": "", "day": day, "place_refs": [], "time_blocks": [
        {"period": period, "body": body, "place_refs": refs} for period, body, refs in blocks
    ]}


def script(request: str, round_number: int):
    """The next model output for this request, after `round_number` rounds of tool results."""
    text = request.casefold()
    if "save slowly" in text:
        # Two saves with a pause between them, so a test can stop the request after the first.
        steps = [tool("search_places", {"query": "top sights", "kind": "attraction", "destination": None}, 1),
                 tool("update_itinerary", {"operations": [op("add", 1, "P1", "10:00")]}, 2),
                 tool("update_itinerary", {"operations": [op("add", 1, "P2", "14:00")]}, 3),
                 answer("Both are saved.")]
        if round_number == 2:
            time.sleep(4)
    elif "find alternatives to" in text:
        steps = [tool("get_itinerary", {}, 1),
                 tool("search_places", {"query": "top sights", "kind": "attraction", "destination": None}, 2),
                 answer("Here are some nearby alternatives.", ["P1", "P2"])]
    elif "seafood" in text:
        steps = [tool("search_places", {"query": "seafood", "kind": "restaurant", "destination": None}, 1),
                 answer("Two seafood spots near the river.", ["P1", "P2"])]
    elif "step-free evening" in text:
        steps = [tool("search_places", {"query": "accessible sights", "kind": "attraction", "destination": None}, 1),
                 tool("update_itinerary", {"operations": [op("add", 1, "P1", "18:00"), op("add", 1, "P2", "19:35")],
                                           "check_step_free": True}, 2),
                 answer("Here’s your evening plan.")]
    elif "is still empty" in text:
        # The follow-up "Plan with AI" sends for a day a planning request left empty.
        day = int(text.split("plan day ")[1].split()[0])
        steps = [tool("search_places", {"query": "seafood", "kind": "restaurant", "destination": None}, 1),
                 tool("update_itinerary", {"operations": [op("add", day, "P4", "12:30")]}, 2),
                 answer(f"Day {day} is planned now.")]
    elif text.startswith("plan day 2 of"):
        steps = [tool("search_places", {"query": "top sights", "kind": "attraction", "destination": None}, 1),
                 tool("update_itinerary", {"operations": [op("add", 2, "P3", "10:00")]}, 2),
                 answer("Day 2 is planned.")]
    elif text.startswith("plan day ") and not text.startswith("plan day 1 of"):
        # A reply without a save must leave that day available for retry.
        steps = [answer("That day is planned too.")]
    elif text.startswith("plan every day") or text.startswith("plan day 1 of"):
        steps = [tool("search_places", {"query": "top sights", "kind": "attraction", "destination": None}, 1),
                 tool("update_itinerary", {"operations": [op("add", 1, "P1", "10:00"), op("add", 1, "P2", "14:00")]}, 2),
                 *([] if text.startswith("plan day 1 of") else [tool("update_itinerary", {"operations": [op("add", 2, "P3", "10:00")]}, 3)]),
                 answer("Your days are planned.", sections=[
                     day_section(1, "Castle and tram museum", [
                         ("morning", "Start at the viewpoint.", ["P1"]),
                         ("afternoon", "Spend the afternoon at the tram museum.", ["P2"]),
                         ("evening", "Keep the evening flexible.", []),
                     ]),
                     day_section(2, "Riverside walk", [("morning", "Explore the garden.", ["P3"])]),
                 ])]
    elif text.startswith("plan a zigzag day"):
        steps = [tool("search_places", {"query": "top sights", "kind": "attraction", "destination": None}, 1),
                 tool("update_itinerary", {"operations": [op("add", 1, "P1", "09:00"), op("add", 1, "P2", "12:00"),
                                                          op("add", 1, "P3", "15:00")]}, 2),
                 answer("Your day is planned.")]
    elif "swap day 1 for sights" in text:
        steps = [tool("get_itinerary", {}, 1),
                 tool("search_places", {"query": "top sights", "kind": "attraction", "destination": None}, 2),
                 tool("update_itinerary", {"operations": [op("clear_day", 1), op("add", 1, "P1", "10:00"),
                                                          op("add", 1, "P2", "14:00")]}, 3),
                 answer("Day 1 is all sights now.")]
    elif "set a budget of" in text:
        change = {"kind": "budget", "summary": "Set the budget to 1,500 EUR.", "start_date": None, "commitment": None,
                  "target": 1500, "currency": "EUR", "stages": None}
        steps = [tool("propose_trip_change", change, 1), answer("I proposed a budget for your approval.")]
    elif "clear days 1 and 2" in text:
        steps = [tool("get_itinerary", {}, 1), tool("update_itinerary", {"operations": [op("clear_day", 1), op("clear_day", 2)]}, 2),
                 answer("Days 1 and 2 are free now.")]
    elif "clear day 1" in text:
        steps = [tool("get_itinerary", {}, 1), tool("update_itinerary", {"operations": [op("clear_day", 1)]}, 2),
                 answer("Day 1 is free now.")]
    else:
        steps = [answer("I can help with places to see, eat and stay.")]
    return steps[min(round_number, len(steps) - 1)]


def outline(content: str):
    """The trip outline call: one area per day, the places it was shown handed out the way the scripted plan below uses them (day 1 two, day 2 one)."""
    trip = json.loads(content.split("\n", 1)[0])
    refs = re.findall(r"(P\d+) \|", content)
    days = [{"day": day["day"], "title": "Old town highlights" if day["day"] == 1 else f"Riverside day {day['day']}",
             "area": "Old town", "theme": "Close sights, short walks.", "place_refs": refs[{0: slice(0, 2), 1: slice(2, 3)}.get(index, slice(index + 1, index + 2))], "must_see": []}
            for index, day in enumerate(trip["days"])]
    return tool("reply", {"summary": "One area per day, the best-known sights first.", "left_out": "", "days": days}, "outline")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self.send(200, {"ok": True})
        if self.path.startswith("/places/places/"):  # Place Details for a saved place's photo: none here
            return self.send(200, {"id": self.path.rsplit("/", 1)[-1].split("?")[0]})
        if self.path.startswith("/met/locationforecast/2.0/compact"):
            # MET Norway: 18 C every hour for ten days, dry except three days from now, which rains 2 mm an hour.
            start = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
            wet = (start + timedelta(days=3)).date()
            return self.send(200, {"properties": {"timeseries": [
                {"time": (start + timedelta(hours=step)).isoformat().replace("+00:00", "Z"),
                 "data": {"instant": {"details": {"air_temperature": 18.0}},
                          "next_1_hours": {"details": {"precipitation_amount": 2.0 if (start + timedelta(hours=step)).date() == wet else 0.0}}}}
                 for step in range(240)]}})
        self.send(404, {"error": {"message": "not found"}})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        if self.path == "/places/places:searchText":
            center = (body.get("locationBias") or {}).get("circle", {}).get("center") or {}
            base = (center["latitude"], center["longitude"]) if "latitude" in center else LISBON
            BASES.add(base)
            query = body.get("textQuery", "").casefold()
            group = "seafood" if "seafood" in query else "sights"
            kind = body.get("includedType") or "tourist_attraction"
            matches = [place(i, e, kind, base) for i, e in enumerate(PLACES[group])]
            if "accessible sights" in query:
                for match in matches:
                    match["id"] = "stepfree-" + match["id"]
                matches[0]["regularOpeningHours"]["periods"] = [
                    {"open": {"day": 1, "hour": 9}, "close": {"day": 1, "hour": 19}},
                ]
                matches[0]["accessibilityOptions"] = {"wheelchairAccessibleEntrance": False}
            return self.send(200, {"places": matches})
        if self.path == "/routes/directions/v2:computeRoutes":
            if body.get("travelMode") == "TRANSIT":
                line = {"nameShort": "28", "vehicle": {"type": "TRAM"}}
                ride = {"transitLine": line, "headsign": "Campo Ourique", "stopCount": 9,
                        "stopDetails": {"departureStop": {"name": "Sé"}, "arrivalStop": {"name": "Estrela"}}}
                return self.send(200, {"routes": [{"duration": "1080s", "distanceMeters": 4200, "legs": [{"steps": [
                    {"travelMode": "WALK", "staticDuration": "240s"},
                    {"travelMode": "TRANSIT", "staticDuration": "720s", "transitDetails": ride},
                    {"travelMode": "WALK", "staticDuration": "120s"}]}]}]})
            return self.send(200, {"routes": [{"duration": "380s", "distanceMeters": 520}]})
        if self.path == "/routes/distanceMatrix/v2:computeRouteMatrix":
            def latitude(point):
                return point["waypoint"]["location"]["latLng"]["latitude"]

            def index(point):
                latitude_value = point["waypoint"]["location"]["latLng"]["latitude"]
                for base in BASES:
                    step = round((latitude_value - base[0]) / 0.004)
                    if 0 <= step <= 5 and abs(latitude_value - base[0] - step * 0.004) < 1e-6:
                        return step
                return round((latitude_value - LISBON[0]) / 0.004)

            times = {(0, 1): 42, (1, 2): 32, (0, 2): 7}
            if max(map(latitude, body["origins"])) - min(map(latitude, body["origins"])) > 1:
                # Faro, Lisbon, Coimbra, Porto are in ascending latitude order.
                def index(point):
                    city_latitudes = [37.02, 38.72, 40.21, 41.15]
                    return min(range(len(city_latitudes)), key=lambda i: abs(latitude(point) - city_latitudes[i]))

                times = {(1, 2): 80, (2, 3): 65, (0, 3): 180, (1, 3): 190, (0, 2): 200}
            return self.send(200, [
                {"originIndex": i, "destinationIndex": j, "status": {}, "condition": "ROUTE_EXISTS",
                 "duration": f"{60 * times.get(tuple(sorted((index(origin), index(dest)))), 18)}s"}
                for i, origin in enumerate(body["origins"]) for j, dest in enumerate(body["destinations"])
            ])
        if self.path == "/openai/responses":
            items = body.get("input") or []
            last_user = max((i for i, item in enumerate(items) if item.get("role") == "user"), default=0)
            request = items[last_user].get("content") if items else ""
            rounds = sum(1 for item in items[last_user:] if item.get("type") == "function_call_output")
            if str(body.get("instructions", "")).startswith("You are TripWeave's trip planner."):
                return self.send(200, {"status": "completed", "output": [outline(request)],
                                       "usage": {"input_tokens": 400, "output_tokens": 120}})
            output = script(request if isinstance(request, str) else "", rounds)
            if body.get("tool_choice") != "auto" and output["name"] != "reply":
                output = answer("Here is what I have so far.")
            return self.send(200, {"status": "completed", "output": [output],
                                   "usage": {"input_tokens": 50, "output_tokens": 10}})
        self.send(404, {"error": {"message": "not found"}})


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
