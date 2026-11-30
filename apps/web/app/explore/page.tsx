import { Discovery } from "./discovery";
import { JourneyHeader } from "../public-shell";

export default function ExplorePage() {
  return <>
    <JourneyHeader />
    <main className="shell journey-page-main" aria-labelledby="explore-title">
      <h1 id="explore-title">Explore places</h1>
      <p className="journey-intro">Browse the Lisbon and Chengdu sample catalogs, save places, or add them to an itinerary.</p>
      <Discovery />
    </main>
  </>;
}
