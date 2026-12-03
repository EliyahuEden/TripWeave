import { guideForDestination, guideReference, guideSource, planningDays } from "./journey-guides";
import type { DraftPlace, DraftStop, JourneyDraft } from "./types";

const key = (name: string) => name.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").trim();
type Reference = Omit<DraftPlace, "destination" | "duration_minutes">;

export function planDestination(draft: JourneyDraft, index: number, references: Reference[], selected: DraftPlace[]) {
  const city = draft.destinations[index];
  const first = 1 + draft.destinations.slice(0, index).reduce((sum, item) => sum + item.days, 0);
  const firstStay = first + Number(city.arrival_day);
  const stayDays = draft.destinations.reduce((sum, item) => sum + item.days - Number(item.arrival_day), 0);
  const extras = Math.max(0, 180 - draft.stops.length - stayDays * 3);
  const earlierStayDays = draft.destinations.slice(0, index).reduce((sum, item) => sum + item.days - Number(item.arrival_day), 0);
  const pace = draft.preferences?.pace || "balanced";
  const preferred = selected.filter(place => place.destination === city.name);
  const guide = guideForDestination(city.name, city.timezone);
  const curated = guide ? planningDays(guide) : [];
  const seen = new Set(draft.stops.filter(stop => stop.day >= first && stop.day < first + city.days).map(stop => key(stop.name)));
  const output: DraftStop[] = [];

  for (let day = firstStay; day < first + city.days; day++) {
    const offset = day - firstStay;
    const theme = curated[offset];
    const saved = draft.stops.filter(stop => stop.day === day);
    const savedVisits = saved.filter(stop => stop.category !== "Food");
    const limit = 1 + (pace !== "relaxed" && earlierStayDays + offset < extras ? 1 : 0);
    let remaining = 1440 - saved.reduce((sum, stop) => sum + stop.duration_minutes, 0);
    const create = (name: string, category: DraftStop["category"], duration: number, notes: string,
      ref?: Pick<Reference, "latitude" | "longitude" | "article_id">): DraftStop | undefined => {
      if (duration > remaining) return;
      remaining -= duration;
      seen.add(key(name));
      return { id: crypto.randomUUID(), day, name: name.slice(0, 120), category, duration_minutes: duration,
        notes: ref?.article_id ? `Location reference: https://en.wikipedia.org/?curid=${ref.article_id}` : notes,
        latitude: ref?.latitude ?? null, longitude: ref?.longitude ?? null };
    };
    const source = theme && guide ? `Destination guide: ${guideSource(guide)}` : "";
    const visits: DraftStop[] = [];
    const curatedNames = new Set(curated.flatMap(item => item.visits).map(key));
    const relevant = references.filter(item => item.category !== "Food" && !curatedNames.has(key(item.name)));
    const candidates = [...preferred.filter(place => place.category !== "Food").map(place => place.name),
      ...(theme?.visits.slice(0, 1) ?? []), ...(offset === 0 || !theme ? relevant.map(ref => ref.name) : []),
      ...(theme?.visits.slice(1) ?? []), ...relevant.map(ref => ref.name)];

    for (const name of candidates) {
      if (visits.length + savedVisits.length >= limit) break;
      if (seen.has(key(name))) continue;
      const selectedPlace = preferred.find(place => key(place.name) === key(name));
      const ref = selectedPlace ?? references.find(place => key(place.name) === key(name));
      const visit = create(name, ref?.category ?? "Sightseeing", selectedPlace?.duration_minutes ?? (pace === "active" ? 65 : 90), source,
        ref ?? (guide && guideReference(guide, name)));
      if (visit) visits.push(visit);
    }
    if (!visits.length && !savedVisits.length) {
      const walk = create(`Explore ${city.name.split(",")[0]}`, "Other", 60, "Open time for a local walk. Use Places to try to choose a specific attraction.");
      if (walk) visits.push(walk);
    }
    const meals: DraftStop[] = [];
    const mealIdeas = [theme?.lunch, theme?.dinner];
    const foodCount = saved.filter(stop => stop.category === "Food").length;
    const anchor = visits[0] && visits[0].category !== "Other" ? visits[0].name : savedVisits[0]?.name ?? city.name.split(",")[0];
    for (let meal = Math.min(2, foodCount); meal < 2; meal++) {
      const label = meal === 0 ? "Lunch" : "Dinner";
      const idea = mealIdeas[meal];
      const options = [...preferred, ...references].filter(item => item.category === "Food" && !seen.has(key(item.name)));
      const ref = options.find(item => idea?.length && key(idea).includes(key(item.name))) ??
        options.find(item => !mealIdeas.some(value => value?.length && key(value).includes(key(item.name))));
      const name = ref ? `${label} at ${ref.name}` : idea ?? `${label} near ${anchor}`;
      const stop = create(name, "Food", 50, idea && !ref ? source : "Choose a restaurant nearby and check its hours.", ref);
      if (ref) seen.add(key(ref.name));
      if (stop) meals.push(stop);
    }
    output.push(...visits.slice(0, 1), ...meals.slice(0, 1), ...visits.slice(1), ...meals.slice(1));
  }
  return output;
}
