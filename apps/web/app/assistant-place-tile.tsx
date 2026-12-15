// A place the assistant found, as a card in its answer: photo, rating, and the buttons to add or show it.
import { ArrowLeftRight, Check, ExternalLink, Hotel, Landmark, MapPin, Moon, Plus, Star, Sun, Sunrise, Utensils } from "lucide-react";
import { useState } from "react";
import { placePhoto } from "./place-photography";
import { dateLabel, placePriceLevels, type Activity, type Category } from "./types";

/** A real place the assistant found (Google Places) or, when live search is off, a TripWeave sample place. */
export type PlaceCard = {
  ref: string; name: string; kind: string; source: string; latitude: number; longitude: number; provider_id?: string;
  address?: string | null; rating?: number | null; rating_count?: number | null; price_level?: number | null;
  summary?: string | null; open_now?: boolean | null; hours?: string[];
  photo?: { name: string; credits: { name: string; url: string | null }[] } | null;
  maps_url?: string | null; website?: string | null; category?: Category; duration_minutes?: number;
  /** Google's details are kept for about a month; after that only the name and place id remain. */
  expired?: boolean;
};

export const KIND_LABEL: Record<string, string> = {
  attraction: "Sight", museum: "Museum", park: "Park", restaurant: "Restaurant", cafe: "Café",
  nightlife: "Bar", shopping: "Shopping", hotel: "Hotel",
};
export const KIND_ICON: Record<string, typeof MapPin> = { restaurant: Utensils, cafe: Utensils, nightlife: Utensils, hotel: Hotel, museum: Landmark, attraction: Landmark };
export const periods = { morning: { label: "Morning", icon: Sunrise }, afternoon: { label: "Afternoon", icon: Sun },
  evening: { label: "Evening", icon: Moon } };

export function matchesPlaceCard(activity: Activity, card: PlaceCard) {
  if (card.provider_id && card.source !== "sample") return activity.place.provider_place_id === card.provider_id;
  return activity.place.source === "sample" && activity.place.name === card.name &&
    activity.place.latitude === card.latitude && activity.place.longitude === card.longitude;
}

export function photoUrl(card: PlaceCard, width = 192) {
  return card.photo ? `/api/v1/places/photo?name=${encodeURIComponent(card.photo.name)}&width=${width}` : null;
}

export function bookingUrl(card: PlaceCard) {
  return `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(`${card.name} ${card.address ?? ""}`.trim())}`;
}

export function PlaceTile({ card, days, preferredDay, visits, editable, busy, onAdd, onMap, replacement, onReplace }: {
  card: PlaceCard; days: string[]; preferredDay?: string; visits: Activity[];
  editable: boolean; busy: boolean; onAdd: (card: PlaceCard, day: string) => void; onMap: (card: PlaceCard, day: string) => void;
  replacement?: Activity; onReplace: (card: PlaceCard) => void;
}) {
  const [choice, setDay] = useState("");
  const day = days.includes(choice) ? choice : preferredDay ?? days[0] ?? "";
  const inItinerary = visits.some(activity => activity.day === day && matchesPlaceCard(activity, card));
  const samplePhoto = card.source === "sample" ? placePhoto(card.name) : undefined;
  const image = photoUrl(card) ?? samplePhoto?.src;
  const Icon = KIND_ICON[card.kind] ?? MapPin;
  const credit = card.photo?.credits[0];
  return <li className="ta-place">
    <div className="ta-place-photo" data-empty={!image || undefined}>
      {image ? <img src={image} alt="" width={84} height={84} loading="lazy" decoding="async" /> : <Icon size={22} aria-hidden="true" />}
    </div>
    <div className="ta-place-body">
      <h4>{card.name}</h4>
      <p className="ta-place-meta">
        <span>{KIND_LABEL[card.kind] ?? "Place"}</span>
        {card.rating != null && <span className="ta-rating"><Star size={12} aria-hidden="true" />
          {card.rating.toFixed(1)}{card.rating_count != null && <span className="ta-count"> ({card.rating_count.toLocaleString("en")})</span>}</span>}
        {card.price_level != null && <span>{placePriceLevels[card.price_level]}</span>}
        {card.open_now != null && <span className={card.open_now ? "ta-open" : "ta-closed"}>{card.open_now ? "Open now" : "Closed now"}</span>}
      </p>
      {card.summary && <p className="ta-place-summary">{card.summary}</p>}
      {card.expired && <p className="ta-place-summary">Details expired. Ask again to see current hours and photos.</p>}
      {!card.expired && <div className="ta-place-actions">
        {editable && days.length > 0 && !replacement && <div className="ta-add">
          <label><span className="sr-only">Day for {card.name}</span>
            <select value={day} onChange={event => setDay(event.target.value)} disabled={busy}>
              {days.map((date, index) => <option key={date} value={date}>Day {index + 1} · {dateLabel(date, { month: "short", day: "numeric" })}</option>)}
            </select></label>
          {inItinerary ? <span className="ta-place-added"><Check size={14} aria-hidden="true" /> In itinerary</span> :
            <button type="button" className="ta-add-button" disabled={busy || !day} onClick={() => onAdd(card, day)}>
              <Plus size={14} aria-hidden="true" /> Add</button>}
        </div>}
        {editable && replacement && !inItinerary && <button type="button" className="ta-add-button" disabled={busy}
          aria-label={`Replace ${replacement.place.name} with ${card.name}`} onClick={() => onReplace(card)}>
          <ArrowLeftRight size={14} aria-hidden="true" /> Replace stop
        </button>}
        {day && Number.isFinite(card.latitude) && Number.isFinite(card.longitude) &&
          <button type="button" className="ta-map-button" aria-label={`Show ${card.name} on map`} onClick={() => onMap(card, day)}>
            <MapPin size={14} aria-hidden="true" /> Show on map
          </button>}
        {card.kind === "hotel" && <a href={bookingUrl(card)} target="_blank" rel="noreferrer">Check prices <ExternalLink size={12} aria-hidden="true" /></a>}
        {card.maps_url && <a href={card.maps_url} target="_blank" rel="noreferrer">Google Maps <ExternalLink size={12} aria-hidden="true" /></a>}
      </div>}
      {credit && <p className="ta-credit">Photo: {credit.url ? <a href={credit.url} target="_blank" rel="noreferrer">{credit.name}</a> : credit.name}</p>}
      {samplePhoto && <p className="ta-credit">Photo: <a href={samplePhoto.file} target="_blank" rel="noreferrer">{samplePhoto.author}</a>
        {" · "}<a href={samplePhoto.url} target="_blank" rel="noreferrer">{samplePhoto.license}</a></p>}
    </div>
  </li>;
}
