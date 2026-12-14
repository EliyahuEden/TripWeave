export type SampleCity = "lisbon" | "chengdu";

export const tripViews = ["overview", "stages", "alternatives", "planning", "conflicts", "commitments", "sharing", "history", "budget"] as const;
export type TripViewName = typeof tripViews[number];

const tripIdPattern = /^[a-z0-9-]{1,80}$/;

export function sampleHref(city: SampleCity) {
  return "/samples/" + city;
}

export function studioHref(id: string, day?: string, stop?: string | null) {
  const path = id === "sample" ? sampleHref("chengdu") : id === "sample-lisbon" ?
    sampleHref("lisbon") : "/trips/" + encodeURIComponent(id) + "/studio";
  const query = new URLSearchParams();
  if (day) query.set("day", day);
  if (stop) query.set("stop", stop);
  return query.size ? path + "?" + query : path;
}

export function studioTarget(url: URL) {
  const privateRoute = /^\/trips\/([^/]+)\/studio\/?$/.exec(url.pathname);
  if (privateRoute) return privateRoute[1];
  if (url.pathname === sampleHref("lisbon")) return "sample-lisbon";
  if (url.pathname === sampleHref("chengdu")) return "sample";
  return null;
}

export function legacyStudioHref(params: Record<string, string | string[] | undefined>) {
  const trip = typeof params.trip === "string" && tripIdPattern.test(params.trip) ? params.trip : null;
  const day = typeof params.day === "string" ? params.day : undefined;
  const stop = typeof params.stop === "string" ? params.stop : undefined;
  if (trip) return studioHref(trip, day, stop);
  if (params.example === "lisbon" || params.example === "chengdu") {
    return studioHref(params.example === "lisbon" ? "sample-lisbon" : "sample", day, stop);
  }
  return null;
}

export function tripReturn(value: string | null) {
  if (value && /^\/explore\/trips\/[a-z0-9-]{1,80}(?:\?resume=[a-f0-9-]{36})?$/.test(value)) return value;
  if (value === "/plan/prompt") return value;
  if (value === "/settings" || value === "/studio?start=import" || value === "/trips" || value === "/explore" || (value === "/studio?start=manual" || value === "/studio?start=brief")) return value;
  if (!value?.startsWith("/trips/")) return null;
  const url = new URL(value, "https://tripweave.invalid");
  if (url.origin !== "https://tripweave.invalid") return null;
  const detail = /^\/trips\/([a-z0-9-]{1,80})\/([a-z-]+)$/.exec(url.pathname);
  if (detail && tripViews.some(view => view === detail[2])) return url.pathname;
  const today = /^\/trips\/([a-z0-9-]{1,80})\/today$/.exec(url.pathname);
  if (today) {
    const day = url.searchParams.get("day");
    return url.pathname + (day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? "?day=" + day : "");
  }
  const id = studioTarget(url);
  if (!id || !tripIdPattern.test(id)) return null;
  return studioHref(id, url.searchParams.get("day") ?? undefined, url.searchParams.get("stop"));
}
