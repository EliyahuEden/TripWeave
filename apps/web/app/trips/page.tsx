import { JourneyHeader } from "../public-shell";
import { TripLibrary } from "./trip-library";

export default function TripsPage() {
  return <>
    <JourneyHeader />
    <main className="shell journey-page-main" aria-labelledby="library-title">
      <h1 id="library-title">My trips</h1>
      <TripLibrary />
    </main>
  </>;
}
