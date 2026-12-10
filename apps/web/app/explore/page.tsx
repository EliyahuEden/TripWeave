import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { AtlasPage } from "../atlas-shell";
import { DestinationPhotoCredit } from "../destination-picture";
import { localDestinationPhoto } from "../destination-photos";
import { exploreGuides, guideCity } from "../journey-guides";

export default function ExplorePage() {
  return <AtlasPage active="explore">
    <header className="explore-heading">
      <div><h1>Explore trips</h1><p>Pick a city to see three days of highlights. Copy a trip and the AI plans each day around them, with places to eat and travel times.</p></div>
    </header>
    <ul className="explore-collection" aria-label="Ready-to-copy itineraries">
      {exploreGuides.map((guide, index) => {
        const city = guideCity(guide);
        const photo = localDestinationPhoto(city.name);
        return <li key={guide.slug}>
          <Link className="explore-card" href={`/explore/trips/${guide.slug}`}>
            {/* Resized per screen; the first row is on screen at load, so it is not lazy. */}
            {photo && <Image src={photo.src} alt="" width={640} height={328} sizes="(max-width: 720px) 100vw, (max-width: 1100px) 50vw, 420px"
              loading={index < 3 ? "eager" : "lazy"} fetchPriority={index === 0 ? "high" : undefined} />}
            <div><span>{city.name}, {city.country} · {guide.days.length} days</span>
              <h2>{guide.title}</h2><p>{guide.description}</p><ArrowUpRight size={20} aria-hidden="true" /></div>
          </Link>
          <DestinationPhotoCredit photo={photo} />
        </li>;
      })}
    </ul>
  </AtlasPage>;
}
