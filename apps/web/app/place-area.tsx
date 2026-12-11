"use client";
import { usePlacePhoto } from "./place-photo";
import type { Activity } from "./types";

const NOT_LATIN = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;

/**
 * The neighbourhood and city from an English address, smallest first:
 * "570-120 Gionmachi, Higashiyama Ward, Kyoto, 605-0074, Japan" and
 * "Japan, 〒605-0074 Kyoto, Higashiyama Ward, Gionmachi, 570-120" both give "Higashiyama Ward, Kyoto".
 */
export function addressArea(address: string) {
  const raw = address.split(",").map(part => part.trim()).filter(Boolean);
  // Google writes some countries' addresses largest place first, ending in the street number.
  const countryFirst = raw.length > 2 && /\d/.test(raw.at(-1)!) && !/\d/.test(raw[0]);
  // A trailing postal code ("…, China, 100061") is not the country; drop it so the country is last.
  while (!countryFirst && raw.length > 1 && !/\p{L}/u.test(raw.at(-1)!)) raw.pop();
  const parts = raw.slice(countryFirst ? 1 : 0, countryFirst ? undefined : -1)
    .map(part => part.replace(/〒?\s*\d[\d\-–]*/g, " ").replace(/\s+/g, " ").trim())
    .filter(part => part && !NOT_LATIN.test(part));
  return (countryFirst ? parts.slice(0, 2).reverse() : parts.slice(-2)).join(", ");
}

/**
 * Where a stop is, in English, for places Google only names in another script (such as 楽食). Real address data only.
 * The address comes live with the stop's photo details (the same request): Google's terms don't let us store it.
 */
export function PlaceArea({ activity, className }: { activity: Activity; className?: string }) {
  const local = NOT_LATIN.test(activity.place.name);
  const address = usePlacePhoto(local ? activity.place.provider_place_id : undefined)?.address;
  if (!local || !address) return null;
  const area = addressArea(address);
  return area ? <small className={className} lang="en" title={address}>{area}</small> : null;
}
