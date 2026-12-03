import Link from "next/link";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import { Discovery } from "./discovery";
import { AtlasPage } from "../atlas-shell";
import { DestinationPhotoCredit } from "../destination-picture";
import { localDestinationPhoto } from "../destination-photos";
import { guideCity, journeyGuides } from "../journey-guides";
import { SamplePreview } from "../sample-preview";

export default function ExplorePage() {
  return <AtlasPage active="explore">
    <header className="explore-heading">
      <div><h1>Explore trips</h1><p>Pick a city and open a three-day itinerary with sights, lunch, and dinner. Copy any trip to make it your own.</p></div>
      <a href="#explore-places">Browse individual places <ArrowDown size={15} aria-hidden="true" /></a>
    </header>
    <ul className="explore-collection" aria-label="Ready-to-copy itineraries">
      {journeyGuides.map(guide => {
        const city = guideCity(guide);
        const photo = localDestinationPhoto(city.name);
        return <li key={guide.slug}>
          <Link className="explore-card" href={`/explore/trips/${guide.slug}`}>
            {photo && <img src={photo.src} alt="" loading="lazy" width="640" height="360" />}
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
    <details id="lisbon-preview" className="explore-places guide-preview"><summary>Interactive Lisbon sample</summary><SamplePreview /></details>
  </AtlasPage>;
}
