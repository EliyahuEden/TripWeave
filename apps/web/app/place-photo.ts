"use client";

import { useEffect, useState } from "react";

export type PhotoInfo = { name: string; credits: { name: string; url: string | null }[]; address?: string };

const known = new Map<string, Promise<PhotoInfo | null>>();

/** The first Google photo of a saved place and its required credit; null when there is none or photos are off. */
export function usePlacePhoto(placeId: string | undefined): PhotoInfo | null {
  const [info, setInfo] = useState<{ id: string; value: PhotoInfo | null } | null>(null);
  useEffect(() => {
    if (!placeId) return;
    let active = true;
    let pending = known.get(placeId);
    if (!pending) {
      pending = fetch("/api/v1/places/photo-info?place=" + encodeURIComponent(placeId))
        .then(response => response.ok ? response.json() as Promise<PhotoInfo> : null).catch(() => null);
      known.set(placeId, pending);
    }
    void pending.then(value => { if (active) setInfo({ id: placeId, value }); });
    return () => { active = false; };
  }, [placeId]);
  return info && info.id === placeId ? info.value : null;
}

export function photoSource(info: PhotoInfo, width: number) {
  return `/api/v1/places/photo?name=${encodeURIComponent(info.name)}&width=${width}`;
}
