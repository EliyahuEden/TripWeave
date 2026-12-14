"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Bookmark, Clock3, MapPin } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AtlasLoading } from "../atlas-feedback";
import { placePhoto } from "../place-photography";
import { CoordinateMap } from "../coordinate-map";
import { PhotoCredit } from "../public-shell";
import { studioHref } from "../journey-routes";
import { ApiError, categories, request, type Activity, type SamplePlace, type TripSummary } from "../types";

type City = "all" | "lisbon" | "chengdu";
const cityNames = { lisbon: "Lisbon", chengdu: "Chengdu" };

function cityOf(place: SamplePlace): Exclude<City, "all"> {
  return place.id.startsWith("lisbon-") ? "lisbon" : "chengdu";
}

function normalize(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

export function Discovery({ initialPlace }: { initialPlace?: string }) {
  const router = useRouter();
  const [catalog, setCatalog] = useState<SamplePlace[]>();
  const [saved, setSaved] = useState<string[]>([]);
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [search, setSearch] = useState("");
  const [city, setCity] = useState<City>("all");
  const [category, setCategory] = useState("");
  const [onlySaved, setOnlySaved] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [chosenTrip, setChosenTrip] = useState("");
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    request<SamplePlace[]>("/sample/places").then(value => {
      if (live) setCatalog(value);
    }, () => { if (live) setError("Could not load sample places. Try again."); });
    request<{ signed_in: boolean }>("/auth/session").then(async session => {
      if (!live || !session.signed_in) return;
      const ids = await request<string[]>("/catalog/saved");
      if (!live) return;
      setSignedIn(true);
      setSaved(ids);
      const rows = await request<TripSummary[]>("/trips");
      if (live) setTrips(rows.filter(row => !row.archived && row.role !== "viewer"));
    }).catch(cause => {
      if (live && !(cause instanceof ApiError && cause.status === 401)) setError("Could not load your saved places or trips.");
    });
    return () => { live = false; };
  }, [attempt]);

  const results = useMemo(() => (catalog ?? []).filter(place => {
    const placeCity = cityOf(place);
    const query = normalize(search.trim());
    return (city === "all" || city === placeCity) && (!category || category === place.category) &&
      (!onlySaved || saved.includes(place.id)) &&
      (!query || normalize(place.name + " " + cityNames[placeCity] + " " + place.category).includes(query));
  }), [catalog, search, city, category, onlySaved, saved]);
  const place = initialPlace ? catalog?.find(item => item.id === initialPlace) :
    results.find(item => item.id === selected) ?? results[0];
  const photo = place && placePhoto(place.name);
  const currentCity = place ? cityOf(place) : undefined;
  const trip = trips.find(item => item.id === chosenTrip) ?? trips[0];
  const addHref = trip && place ? studioHref(trip.id) + "?place=" + encodeURIComponent(place.id) : null;
  const pins = results.filter(item => place && cityOf(item) === cityOf(place)).map<Activity>((item, position) => ({
    id: item.id, position, day: "", duration_minutes: item.duration_minutes, start_time: null, locked: false,
    notes: "", place: { ...item, source: "sample", hours_status: "unknown", recorded_at: null },
  }));

  async function toggleSave(id: string) {
    const exists = saved.includes(id);
    setPending(true);
    setError("");
    try {
      await request<void>("/catalog/saved/" + id, exists ? "DELETE" : "PUT");
      setSaved(current => exists ? current.filter(item => item !== id) : [...current, id]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update your shortlist.");
    } finally {
      setPending(false);
    }
  }

  return <section className="discovery" aria-label="Sample place discovery">
    {!initialPlace && <div className="discovery-filters">
      <label>Search places<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label>Destination<select value={city} onChange={event => setCity(event.target.value as City)}>
        <option value="all">All destinations</option><option value="lisbon">Lisbon</option><option value="chengdu">Chengdu</option>
      </select></label>
      <label>Category<select value={category} onChange={event => setCategory(event.target.value)}>
        <option value="">All categories</option>{categories.map(item => <option key={item}>{item}</option>)}
      </select></label>
      {signedIn && <button type="button" className="button secondary" aria-pressed={onlySaved}
        onClick={() => setOnlySaved(!onlySaved)}><Bookmark size={16} /> Saved only</button>}
    </div>}
    {error && <p role="alert" className="message error">{error} <button className="button quiet"
      onClick={() => { setError(""); setAttempt(value => value + 1); }}>Retry</button></p>}
    {!catalog ? <AtlasLoading>Loading sample places…</AtlasLoading> : !place ? <p role="status">
      {initialPlace ? "This place is unavailable in the sample catalog." : onlySaved && !saved.length ? "Your shortlist is empty." : "No sample places match these filters."}
    </p> : <div className={"discovery-layout" + (initialPlace ? " place-page-layout" : "")}>
      <div className="discovery-places">
      {!initialPlace && <div>
        <p className="run-scope" role="status">{results.length} sample {results.length === 1 ? "place" : "places"}</p>
        <ul className="discovery-list" aria-label="Place results">
          {results.map(item => <li key={item.id}>
            <button type="button" aria-pressed={place.id === item.id} onClick={() => setSelected(item.id)}>
              {placePhoto(item.name) ? <Image className="result-thumb" src={placePhoto(item.name)!.src} width={76} height={68} alt="" /> : <span className="result-symbol"><MapPin size={22} aria-hidden="true" /></span>}<span><strong>{item.name}</strong><small>{cityNames[cityOf(item)]} · {item.category}</small></span>
            </button>
          </li>)}
        </ul>
      </div>}
      <div className="discovery-detail atlas-panel">
        {initialPlace && currentCity && <figure className="place-city-photo">
          <div><Image src={photo?.src ?? (currentCity === "lisbon" ? "/lisbon.webp" : "/chengdu.jpg")} alt="" fill sizes="(max-width: 720px) 100vw, 700px" /></div>
          <figcaption>{photo ? <>{place.name} · <Link href="/photography">{photo.author} · {photo.license}</Link></> : <>{cityNames[currentCity]} city view · <PhotoCredit city={currentCity} /></>}</figcaption>
        </figure>}
        {initialPlace ? <h1>{place.name}</h1> : <h2>{place.name}</h2>}
        <p>{cityNames[cityOf(place)]} · {place.duration_minutes} min sample visit. Opening hours and travel times are unknown.</p>
        {initialPlace && <dl className="place-facts">
          <div><dt><MapPin size={16} aria-hidden="true" /> Location</dt><dd>{place.latitude}, {place.longitude} · Sample coordinates</dd></div>
          <div><dt><Clock3 size={16} aria-hidden="true" /> Opening hours</dt><dd>Unknown</dd></div>
          <div><dt>Category</dt><dd>{place.category}</dd></div>
        </dl>}
        <div className="journey-actions">
          {!initialPlace && <Link className="button secondary" href={"/explore/" + place.id}>Place details <ArrowUpRight size={16} aria-hidden="true" /></Link>}
          {signedIn ? <button type="button" className="button secondary" disabled={pending}
            onClick={() => void toggleSave(place.id)}><Bookmark size={16} aria-hidden="true" />{saved.includes(place.id) ? "Remove from saved" : "Save place"}</button> :
            <Link className="button secondary" href="/studio?auth=sign-in&next=%2Fexplore">Sign in to save places</Link>}
        </div>
        {trip && addHref ? <div className="discovery-add">
          <label>Choose a trip<select value={trip.id} onChange={event => setChosenTrip(event.target.value)}>
            {trips.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <Link href={addHref} className="button primary">Add to trip</Link>
        </div> : <Link href="/plan" className="journey-text-link">Create a trip to add places</Link>}
        </div></div>
      {!initialPlace && <div className="discovery-map"><CoordinateMap key={cityOf(place)} activities={pins} selected={place.id} onSelect={setSelected} /></div>}
      {initialPlace && <div className="place-context">
        <CoordinateMap key={cityOf(place)} activities={pins} selected={place.id} onSelect={id => router.replace("/explore/" + id)} />
        <section className="atlas-panel" aria-label="More places in this destination">
          <h2>More places in {cityNames[cityOf(place)]}</h2>
          <ul className="overview-days">{results.filter(item => item.id !== place.id && cityOf(item) === currentCity).map(item =>
            <li key={item.id}><Link href={"/explore/" + item.id}><strong>{item.name}</strong><small>{item.category}</small></Link></li>)}</ul>
        </section>
      </div>}
    </div>}
  </section>;
}
