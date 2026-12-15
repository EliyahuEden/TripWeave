import Image from "next/image";
import Link from "next/link";
import { destinationPresets } from "./destination-presets";
import { localDestinationPhoto } from "./destination-photos";

const SLUGS = ["lisbon", "paris", "rome", "tokyo", "new-york", "london"];

/** Until a place is chosen the map is a pale world with nothing on it, so these photographs give the page somewhere to start. */
export function DestinationShowcase() {
  const tiles = SLUGS.flatMap(slug => {
    const city = destinationPresets.find(item => item.slug === slug);
    const photo = city && localDestinationPhoto(city.name + ", " + city.country);
    return city && photo ? [{ city, photo }] : [];
  });
  return <aside className="tp-showcase" aria-labelledby="showcase-title">
    <h2 id="showcase-title">Need an idea? Start with one of these</h2>
    <ul>{tiles.map(({ city, photo }) => <li key={city.slug}>
      <Link href={`/plan?destination=${city.slug}`}>
        <Image src={photo.src} alt="" width={240} height={160} />
        <span><strong>{city.name}</strong><small>{city.country}</small></span>
      </Link></li>)}</ul>
    <details><summary>Photo credits</summary>
      <p>{tiles.map(({ city, photo }) => <span key={city.slug}>{city.name}: <a href={photo.source} target="_blank" rel="noreferrer">{photo.artist}</a>
        {" · "}<a href={photo.licenseUrl} target="_blank" rel="noreferrer">{photo.license}</a>{" "}</span>)}</p>
    </details>
  </aside>;
}
