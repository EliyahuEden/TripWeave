"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { photoSource, usePlacePhoto } from "./place-photo";
import { placePhoto } from "./place-photography";
import type { Activity } from "./types";

/** The stop's picture: its Google photo, a bundled sample photo, or the category icon. */
export function StopPhoto({ activity, icon }: { activity: Activity; icon: ReactNode }) {
  const google = usePlacePhoto(activity.place.provider_place_id);
  const sample = activity.place.source === "sample" && placePhoto(activity.place.name);
  if (google) return <img className="stop-thumb" src={photoSource(google, 192)} alt="" width={64} height={64} loading="lazy" decoding="async" />;
  if (sample) return <Image className="stop-thumb" src={sample.src} alt="" width={64} height={64} />;
  return <span className="category-icon" data-category={activity.place.category}>{icon}</span>;
}

/** Google asks for the photographer's credit wherever its photo is shown. */
export function StopPhotoCredit({ activity, onPhoto = false }: { activity: Activity; onPhoto?: boolean }) {
  // On a stop card the link is reached with the arrow keys (see the studio timeline), not with Tab.
  const google = usePlacePhoto(activity.place.provider_place_id);
  const credit = google?.credits[0];
  if (!credit) return null;
  // On a stop card the credit sits on the photo itself, so it stays visible without adding a text line to every stop.
  if (onPhoto) return <small className="tp-photo-credit-overlay" title={"Photo: " + credit.name}>{credit.url
    ? <a href={credit.url} target="_blank" rel="noreferrer" tabIndex={-1} data-card-link>© {credit.name}</a> : "© " + credit.name}</small>;
  return <small className="tp-photo-credit">Photo: {credit.url ? <a href={credit.url} target="_blank" rel="noreferrer">{credit.name}</a> : credit.name}</small>;
}
