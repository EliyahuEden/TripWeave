"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { guideCity, guideReference, guideSource, journeyGuides } from "../../../journey-guides";
import { ApiError, request, type DraftStop, type JourneyDraft, type Trip } from "../../../types";

export function CopyGuide({ slug }: { slug: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [signIn, setSignIn] = useState(false);
  const payload = useRef<object | null>(null);
  const [aiOn, setAiOn] = useState(false);
  useEffect(() => { void request<{ available: boolean }>("/assistant/capabilities").then(data => setAiOn(data.available), () => {}); }, []);

  /** With the live AI assistant, the guide becomes the outline: a dated trip is created and the assistant fills every day
   * with real places around these highlights. The trip starts a month out; "Choose dates" in the studio changes it. */
  async function planWithAi(guide: (typeof journeyGuides)[number]) {
    const city = guideCity(guide);
    const start = new Date(Date.now() + 30 * 86400000);
    const end = new Date(start.getTime() + (guide.days.length - 1) * 86400000);
    const outline = guide.days.map((day, index) => `Day ${index + 1}, ${day.area}: ${day.visits.join(" and ")}.`).join(" ");
    const trip = await request<Trip>("/trips/from-brief", "POST", {
      name: guide.title, request_key: crypto.randomUUID(), generate: false,
      destinations: [{ name: `${city.name}, ${city.country}`, timezone: city.zone, days: guide.days.length, arrival_day: false }],
      start_date: start.toISOString().slice(0, 10), end_date: end.toISOString().slice(0, 10),
      brief: { pace: "balanced", travelers: 2, protect_arrival: false, interests: [], must_visit: [], places: [] },
      preferences: { instructions: `Build each day around this outline and keep its highlights: ${outline}`.slice(0, 600) },
    });
    router.push(`/trips/${trip.id}/studio?ai=plan`);
  }

  async function copy() {
    if (busy) return;
    const guide = journeyGuides.find(item => item.slug === slug);
    if (!guide) return;
    const live = await request<{ available: boolean }>("/assistant/capabilities").then(data => data.available, () => false);
    if (live) {
      setBusy(true);
      setError("");
      try {
        try { await planWithAi(guide); }
        catch (cause) {
          if (!(cause instanceof ApiError) || cause.status !== 401) throw cause;
          await request("/auth/guest", "POST");
          await planWithAi(guide);
        }
      } catch (cause) {
        if (cause instanceof ApiError && [401, 403].includes(cause.status)) setSignIn(true);
        else setError(cause instanceof Error ? cause.message : "Could not copy this trip.");
        setBusy(false);
      }
      return;
    }
    if (!payload.current) {
      const city = guideCity(guide);
      const stops = guide.days.flatMap((day, index) => [
        { name: day.visits[0], category: "Sightseeing" as const }, { name: day.lunch, category: "Food" as const },
        { name: day.visits[1], category: "Sightseeing" as const }, { name: day.dinner, category: "Food" as const },
      ].map<DraftStop>(stop => {
        const reference = guideReference(guide, stop.name);
        return { ...stop, id: crypto.randomUUID(), day: index + 1, latitude: reference?.latitude ?? null, longitude: reference?.longitude ?? null,
          duration_minutes: stop.category === "Food" ? 45 : 75, notes: reference ? `Location reference: https://en.wikipedia.org/?curid=${reference.article_id}` : `Destination guide: ${guideSource(guide)}` };
      }));
      payload.current = { name: guide.title, destinations: [{ name: `${city.name}, ${city.country}`, days: guide.days.length,
        timezone: city.zone, arrival_day: false }], stops, request_key: crypto.randomUUID() };
    }
    const body = payload.current;
    const create = () => request<JourneyDraft>("/journey-drafts", "POST", body);
    setBusy(true);
    setError("");
    try {
      let draft: JourneyDraft;
      try { draft = await create(); }
      catch (cause) {
        if (!(cause instanceof ApiError) || cause.status !== 401) throw cause;
        await request("/auth/guest", "POST");
        draft = await create();
      }
      router.push(`/trips/${draft.id}/studio`);
    } catch (cause) {
      if (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) setSignIn(true);
      else setError(cause instanceof Error ? cause.message : "Could not copy this trip.");
      setBusy(false);
    }
  }
  return <>{signIn ? <Link className="button primary" href={`/studio?auth=sign-in&next=${encodeURIComponent(`/explore/trips/${slug}`)}`}>Sign in to copy</Link> :
    <button className="button primary" type="button" onClick={() => void copy()} disabled={busy}>{busy ? "Starting your trip…" : "Copy to My Trips"}</button>}
    {aiOn && !signIn && <p className="guide-ai-note">The AI fills each day with real places, meals and travel times around these highlights.</p>}
    {error && <p role="alert">{error}</p>}</>;
}
