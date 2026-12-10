"""Local stand-ins for the OpenAI Responses API, Google Places API (New) and Google Routes API, for the AI browser tests only.

The real TripWeave API talks to this server through TRIPWEAVE_OPENAI_URL and TRIPWEAVE_GOOGLE_PLACES_URL, so the
whole path (tool loop, edits, undo, the browser stream) runs for real while the model's choices are scripted by the
traveller's request. Nothing here is reachable from outside this machine.
"""

import json
import sys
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
        "formattedAddress": f"{index + 1} Rua Exemplo, Lisbon", "rating": rating, "userRatingCount": 120 + index,
        "priceLevel": ["PRICE_LEVEL_FREE", "PRICE_LEVEL_INEXPENSIVE", "PRICE_LEVEL_MODERATE"][price],
        "editorialSummary": {"text": f"A test place called {name}."},
    }


def tool(name, args, n):
    return {"type": "function_call", "name": name, "arguments": json.dumps(args), "call_id": f"call-{n}"}


def op(action, day, ref=None, start=None):
    return {"action": action, "day": day, "place_ref": ref, "activity_id": None, "position": None,
            "start_time": start, "duration_minutes": None, "notes": None}


def answer(text, refs=(), suggestions=("Make day 2 more relaxed",)):
    sections = [{"title": "Suggestions", "body": "Picked for this test.", "place_refs": list(refs)}] if refs else []
    return tool("reply", {"text": text, "sections": sections, "suggestions": list(suggestions)}, "reply")


def script(request: str, round_number: int):
    """The next model output for this request, after `round_number` rounds of tool results."""
    text = request.casefold()
    if "seafood" in text:
        steps = [tool("search_places", {"query": "seafood", "kind": "restaurant", "destination": None}, 1),
                 answer("Two seafood spots near the river.", ["P1", "P2"])]
    elif text.startswith("plan every day"):
        steps = [tool("search_places", {"query": "top sights", "kind": "attraction", "destination": None}, 1),
                 tool("update_itinerary", {"operations": [op("add", 1, "P1", "10:00"), op("add", 1, "P2", "14:00"),
                                                          op("add", 2, "P3", "10:00")]}, 2),
                 answer("Your days are planned.")]
    elif text.startswith("plan a zigzag day"):
        steps = [tool("search_places", {"query": "top sights", "kind": "attraction", "destination": None}, 1),
                 tool("update_itinerary", {"operations": [op("add", 1, "P1", "09:00"), op("add", 1, "P2", "12:00"),
                                                          op("add", 1, "P3", "15:00")]}, 2),
                 answer("Your day is planned.")]
    elif "clear day 1" in text:
        steps = [tool("get_itinerary", {}, 1), tool("update_itinerary", {"operations": [op("clear_day", 1)]}, 2),
                 answer("Day 1 is free now.")]
    else:
        steps = [answer("I can help with places to see, eat and stay.")]
    return steps[min(round_number, len(steps) - 1)]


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
        self.send(404, {"error": {"message": "not found"}})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        if self.path == "/places/places:searchText":
            center = (body.get("locationBias") or {}).get("circle", {}).get("center") or {}
            base = (center["latitude"], center["longitude"]) if "latitude" in center else LISBON
            BASES.add(base)
            group = "seafood" if "seafood" in body.get("textQuery", "").casefold() else "sights"
            kind = body.get("includedType") or "tourist_attraction"
            return self.send(200, {"places": [place(i, e, kind, base) for i, e in enumerate(PLACES[group])]})
        if self.path == "/routes/directions/v2:computeRoutes":
            if body.get("travelMode") == "TRANSIT":
                line = {"nameShort": "28", "vehicle": {"type": "TRAM"}}
                return self.send(200, {"routes": [{"duration": "1080s", "distanceMeters": 4200, "legs": [{"steps": [
                    {"travelMode": "WALK"}, {"travelMode": "TRANSIT", "transitDetails": {"transitLine": line}}]}]}]})
            return self.send(200, {"routes": [{"duration": "380s", "distanceMeters": 520}]})
        if self.path == "/routes/distanceMatrix/v2:computeRouteMatrix":
            def index(point):
                latitude = point["waypoint"]["location"]["latLng"]["latitude"]
                for base in BASES:
                    step = round((latitude - base[0]) / 0.004)
                    if 0 <= step <= 5 and abs(latitude - base[0] - step * 0.004) < 1e-6:
                        return step
                return 0

            times = {(0, 1): 42, (1, 2): 32, (0, 2): 7}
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
            output = script(request if isinstance(request, str) else "", rounds)
            if body.get("tool_choice") != "auto" and output["name"] != "reply":
                output = answer("Here is what I have so far.")
            return self.send(200, {"status": "completed", "output": [output],
                                   "usage": {"input_tokens": 50, "output_tokens": 10}})
        self.send(404, {"error": {"message": "not found"}})


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
