"use client";

import Image from "next/image";
import { Bookmark, MapPin } from "lucide-react";
import { useState } from "react";
import { placePhoto } from "./place-photography";
import { type Activity, type SamplePlace } from "./types";

function straightLineKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const radians = (value: number) => value * Math.PI / 180;
  const angle = Math.sin(radians(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(radians(b.longitude - a.longitude) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, angle)));
}

const topics = ["All places", "Food", "Attractions", "Stays"] as const;
type Topic = typeof topics[number];

export function StudioDiscovery({ catalog, activity, saved, editable, onMap, onAdd, onSave }: {
  catalog: SamplePlace[]; activity: Activity | undefined; saved: string[]; editable: boolean;
  onMap: (place: SamplePlace) => void; onAdd: (place: SamplePlace) => void; onSave: (place: SamplePlace) => Promise<void>;
}) {
  const [topic, setTopic] = useState<Topic>("All places");
  const [hidden, setHidden] = useState<string[]>([]);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const anchor = activity?.place;
  const hasAnchor = anchor?.latitude != null && anchor.longitude != null;
  const results = catalog.filter(place => place.name !== anchor?.name &&
    (topic === "All places" || (topic === "Food" && place.category === "Food") ||
     (topic === "Stays" && place.category === "Stay") || (topic === "Attractions" && ["Sightseeing", "Culture", "Nature"].includes(place.category))))
    .map(place => ({ place, km: anchor?.latitude != null && anchor.longitude != null && place.latitude != null && place.longitude != null ?
      straightLineKm({ latitude: anchor.latitude, longitude: anchor.longitude }, { latitude: place.latitude, longitude: place.longitude }) : null }))
    .sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));
  const suggestions = results.filter(({place}) => !hidden.includes(place.id)).slice(0, 3);

  return <details className="studio-discovery">
    <summary>Explore places</summary>
    <p>{hasAnchor ? `Sample places near ${anchor.name}` : "Places from the destination’s sample catalog"}</p>
    <div className="studio-filter-row" role="group" aria-label="Place suggestions">
      {topics.map(value => <button key={value} type="button" aria-pressed={topic === value} onClick={() => setTopic(value)}>{value}</button>)}
    </div>
    {error && <p className="message error" role="alert">{error}</p>}
    {!suggestions.length && <p>{results.length ? "No more suggestions in this category." : topic === "Stays" ?
      "Hotel availability and prices are unavailable. You can record accommodation in Journey details." : "The sample catalog has no matching places."}</p>}
    {!suggestions.length && !!results.length && <button type="button" className="button quiet"
      onClick={() => setHidden([])}>Restore hidden suggestions</button>}
    <ul>{suggestions.map(({place, km}) => {
      const photo = placePhoto(place.name);
      return <li key={place.id}>
        <div className="studio-discovery-card">
          {photo && <Image src={photo.src} width={56} height={52} alt="" />}
          <div><strong>{place.name}</strong><small>{place.category} · Sample duration {place.duration_minutes} min</small>
            {km !== null && <small>{km.toFixed(1)} km straight-line from selected stop</small>}</div>
        </div>
        <div className="studio-discovery-actions">
          {place.latitude != null && <button type="button" className="button quiet" aria-label={`Map ${place.name}`}
            onClick={() => onMap(place)}><MapPin size={15} aria-hidden="true" /> Map</button>}
          {editable && <button type="button" className="button quiet" aria-label={`Add to day: ${place.name}`}
            onClick={() => onAdd(place)}>Add to day</button>}
          <button type="button" className="button quiet" disabled={Boolean(busy)} aria-pressed={saved.includes(place.id)}
            aria-label={saved.includes(place.id) ? `Saved: ${place.name}. Remove from saved places.` : `Save ${place.name} for later`} onClick={async () => {
              setBusy(place.id); setError("");
              try { await onSave(place); }
              catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update saved places."); }
              finally { setBusy(undefined); }
            }}><Bookmark size={15} aria-hidden="true" /> {saved.includes(place.id) ? "Saved" : "Save"}</button>
          <button type="button" className="button quiet" aria-label={`Hide suggestion for ${place.name}`}
            onClick={() => setHidden(current => [...current, place.id])}>Hide</button>
        </div>
      </li>;
    })}</ul>
  </details>;
}
