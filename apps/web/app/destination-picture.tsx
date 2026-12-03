"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { localDestinationPhoto, type DestinationPhoto } from "./destination-photos";

export function DestinationTripCard({ name, href, children }: { name: string; href: string; children: ReactNode }) {
  const local = localDestinationPhoto(name);
  const [resolved, setResolved] = useState<{ name: string; photo: DestinationPhoto }>();
  const photo = local ?? (resolved?.name === name ? resolved.photo : undefined);
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    if (!name || local) return;
    const controller = new AbortController();
    void fetch("/api/destination-photo?city=" + encodeURIComponent(name), { signal: controller.signal })
      .then(response => response.ok ? response.json() as Promise<DestinationPhoto | null> : null)
      .then(result => { if (result && !controller.signal.aborted) setResolved({ name, photo: result }); })
      .catch(() => {});
    return () => controller.abort();
  }, [name, local]);

  const visiblePhoto = photo?.src !== failed ? photo : undefined;
  return <><Link className="library-trip" href={href}>
    <div className="library-art"><img src={visiblePhoto?.src ?? "/travel-collection.webp"} alt=""
      className="destination-picture" loading="lazy" onError={() => setFailed(visiblePhoto?.src)} /></div>
    {children}
  </Link><DestinationPhotoCredit photo={visiblePhoto} /></>;
}

export function DestinationPhotoCredit({ photo }: { photo: DestinationPhoto | undefined }) {
  return photo ? <span className="destination-photo-credit"><a href={photo.source} target="_blank" rel="noreferrer">{photo.artist}</a>{" · "}
    <a href={photo.licenseUrl} target="_blank" rel="noreferrer">{photo.license}</a> · cropped</span> : null;
}
