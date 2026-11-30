import { Discovery } from "./discovery";
import { AtlasPage } from "../atlas-shell";

export default function ExplorePage() {
  return <AtlasPage active="explore">
      <header className="atlas-page-heading">
      <h1 id="explore-title">Explore places</h1>
      <p>Browse the Lisbon and Chengdu sample catalogs, save places, or add them to an itinerary.</p>
      </header>
      <Discovery />
  </AtlasPage>;
}
