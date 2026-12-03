"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { guideCity, guideReference, guideSource, journeyGuides } from "../../../journey-guides";
import { ApiError, request, type DraftStop, type JourneyDraft } from "../../../types";

export function CopyGuide({ slug }: { slug: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [signIn, setSignIn] = useState(false);
  const payload = useRef<object | null>(null);

  async function copy() {
    if (busy) return;
    const guide = journeyGuides.find(item => item.slug === slug);
    if (!guide) return;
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
    <button className="button primary" type="button" onClick={() => void copy()} disabled={busy}>{busy ? "Copying trip…" : "Copy to My Trips"}</button>}
    {error && <p role="alert">{error}</p>}</>;
}
