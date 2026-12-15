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

  const [datesOpen, setDatesOpen] = useState(false);
  const [start, setStart] = useState("");
  const [people, setPeople] = useState("");
  const key = useRef({ input: "", id: "" });
  const resumeKey = "tw-guide-" + slug;
  const [returnToken, setReturnToken] = useState("");
  useEffect(() => {
    const token = new URL(location.href).searchParams.get("resume");
    if (!token) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(resumeKey) || "null");
      sessionStorage.removeItem(resumeKey);
      if (saved?.token !== token || saved.expires <= Date.now()) return;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser-only state after mount, so the server and first client render match
      setStart(saved.start);
      setPeople(saved.people);
      key.current = saved.key;
      setDatesOpen(true);
      window.history.replaceState(null, "", location.pathname);
    } catch { /* Storage can be disabled. Dates remain editable. */ }
  }, [resumeKey]);

  const guide = journeyGuides.find(item => item.slug === slug);
  const length = guide?.days.length ?? 0;
  const end = start && new Date(Date.parse(start) + (length - 1) * 86400000).toISOString().slice(0, 10);

  async function planWithAi(guide: (typeof journeyGuides)[number]) {
    const city = guideCity(guide);
    const input = JSON.stringify([slug, start, people]);
    if (key.current.input !== input) key.current = { input, id: crypto.randomUUID() };
    const outline = guide.days.map((day, index) => `Day ${index + 1}, ${day.area}: ${day.visits.join(" and ")}.`).join(" ");
    const trip = await request<Trip>("/trips/from-brief", "POST", {
      name: guide.title, request_key: key.current.id, generate: false,
      destinations: [{ name: `${city.name}, ${city.country}`, timezone: city.zone, days: guide.days.length, arrival_day: false }],
      start_date: start, end_date: end,
      brief: { pace: "balanced", travelers: Number(people), protect_arrival: false, interests: [], must_visit: [], places: [] },
      preferences: { instructions: `Build each day around this outline and keep its highlights: ${outline}`.slice(0, 600) },
    });
    router.push(`/trips/${trip.id}/studio?ai=plan`);
  }

  async function copy(generate = false) {
    if (busy) return;
    const guide = journeyGuides.find(item => item.slug === slug);
    if (!guide) return;
    if (generate) {
      setBusy(true);
      setError("");
      try {
        const live = await request<{ available: boolean }>("/assistant/capabilities");
        if (!live.available) throw new Error("AI planning is unavailable. You can still save this guide as a draft.");
        try { await planWithAi(guide); }
        catch (cause) {
          if (!(cause instanceof ApiError) || cause.status !== 401) throw cause;
          await request("/auth/guest", "POST");
          await planWithAi(guide);
        }
      } catch (cause) {
        if (cause instanceof ApiError && [401, 403].includes(cause.status)) {
          const token = crypto.randomUUID();
          try {
            sessionStorage.setItem(resumeKey, JSON.stringify({ token, start, people, key: key.current,
              expires: Date.now() + 15 * 60_000 }));
            setReturnToken(token);
          } catch { /* The sign-in link still works without storage. */ }
          setSignIn(true);
        }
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
  const destination = `/explore/trips/${slug}` + (returnToken ? "?resume=" + returnToken : "");
  return <>{signIn ? <div className="journey-actions">
    {datesOpen && <span>{start} · {people} travelers</span>}
    <Link className="button primary" href={`/studio?auth=sign-in&next=${encodeURIComponent(destination)}`}>Sign in to copy</Link>
    <button type="button" className="button secondary" onClick={() => {
      try { sessionStorage.removeItem(resumeKey); } catch { /* no stored draft */ }
      setSignIn(false); setReturnToken("");
    }}>Cancel</button>
  </div> :
    <div className="journey-actions">
      <button className="button primary" type="button" onClick={() => void copy()} disabled={busy}>Save guide as draft</button>
      {aiOn && <button className="button secondary" type="button" disabled={busy} aria-expanded={datesOpen}
        onClick={() => setDatesOpen(!datesOpen)}>Plan my dates</button>}
    </div>}
    {aiOn && datesOpen && !signIn && <form className="guide-dates" onSubmit={event => { event.preventDefault(); void copy(true); }}>
      <label>Start date<input type="date" required value={start} onChange={event => setStart(event.target.value)} /></label>
      <label>Travelers<input type="number" min={1} max={20} required value={people} onChange={event => setPeople(event.target.value)} /></label>
      <small>{length} days{end && " · Ends " + end}</small>
      <button className="button primary" disabled={busy}>{busy ? "Starting…" : "Plan with AI"}</button>
    </form>}
    {error && <p role="alert">{error}</p>}</>;
}
