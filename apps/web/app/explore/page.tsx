import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import { Discovery } from "./discovery";
import { AtlasPage } from "../atlas-shell";
import { DestinationPhotoCredit } from "../destination-picture";
import { localDestinationPhoto } from "../destination-photos";
import { guideCity, journeyGuides } from "../journey-guides";
import { SamplePreviewDisclosure } from "../sample-preview";

export default function ExplorePage() {
  return <AtlasPage active="explore">
    <header className="explore-heading">
      <div><h1>Explore trips</h1><p>Pick a city and open a three-day itinerary with sights, lunch, and dinner. Copy any trip to make it your own.</p></div>
      <a href="#explore-places">Browse individual places <ArrowDown size={15} aria-hidden="true" /></a>
    </header>
    <ul className="explore-collection" aria-label="Ready-to-copy itineraries">
      {journeyGuides.map((guide, index) => {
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
    <section id="explore-places" className="explore-places" aria-labelledby="explore-title">
      <header className="atlas-page-heading"><h2 id="explore-title">Explore places</h2>
        <p>Save individual places or open the <Link href="/samples/lisbon">interactive Lisbon sample</Link>.</p></header>
      <Discovery />
    </section>
    <SamplePreviewDisclosure />
  </AtlasPage>;
}
