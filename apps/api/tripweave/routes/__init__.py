"""The API's routes, one module per area. Each has `register(app, ctx)`; `main.create_app` calls them all."""

from . import account, assistant, briefs, catalog, collaboration, itinerary, ops, places, planning, trip_routes

MODULES = (ops, assistant, collaboration, planning, places, briefs, catalog, account, itinerary, trip_routes)
