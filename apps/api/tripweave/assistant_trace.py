"""What each tool answered, as a class only: never a request, a place or a saved stop.

A plan that fails can then be told apart (lost context, an empty search, a provider error, a refused save) in the server
log and in the evaluation, without keeping what the traveller or a provider said."""


def result_class(name: str, result: object) -> str:
    """One word for a tool result: applied, refused, found, empty, unavailable, error, sent_back or ok."""
    if not isinstance(result, dict):
        return "unknown"
    error = str(result.get("error") or "")
    if "unavailable" in error or "budget" in error:
        return "unavailable"
    if name == "update_itinerary":
        return "applied" if result.get("applied") else "refused"
    if error:
        return "error"
    if name == "search_places":
        return "found" if result.get("places") else "empty"
    if name == "reply":
        return "ok" if result.get("ok") else "sent_back"
    return "ok"
